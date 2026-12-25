"""Denetim Okyanusu veri derleyici.

kaynak/veri  : ilk paket (3.235 rapor, 51.783 bulgu, 162.031 sayfa) – hiç değiştirilmez
ham/r/*.json.gz : sonradan okunan raporlar (faturakaydi.com.tr/api/okyanus'tan çekilir)
cikti/       : GitHub Pages'e giden yayın (veri/cekirdek.js, veri/b*.js, veri/m*.js, veri/surum.json)

Yeni bulgular konu ağacına, ilk paketteki 51.783 başlıktan öğrenilen kelime modeliyle yerleştirilir.
Yüzdeler ve sayılar her derlemede bütün veriden yeniden hesaplanır.
"""
import collections, datetime, glob, gzip, hashlib, json, math, os, re, shutil, sys

sys.path.insert(0, os.path.dirname(__file__))
from ortak import katla, yuzde, oku_cekirdek, yaz_cekirdek, oku_js_parca, yaz_js_parca

KOK = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KAYNAK = os.path.join(KOK, 'kaynak', 'veri')
HAM = os.path.join(KOK, 'ham', 'r')
CIKTI = os.path.join(KOK, 'cikti')
ESIK = 150000  # Teoman 25.12: 200 bin beklenmeden yayına açıldı; okuma sürüyor
SC = ['Belediye ve bağlı idareler', 'Belediye şirketleri', 'İl özel idareleri', 'Diğer kamu idareleri']
SC_KISA = ['belediye ve bağlı idare', 'belediye şirketi', 'il özel idaresi', 'diğer kamu idaresi']
SON_DONEM = 2023


def jetonlar(s):
    return [w[:7] for w in katla(s).split() if len(w) >= 3 and not w.isdigit()]


class Model:
    """Başlık → konu: önce birebir aynı başlık, yoksa en benzer 7 başlığın oyu (tf-idf kosinüs)."""

    def __init__(self, ornekler, diger):
        self.diger = diger
        self.tam = collections.defaultdict(collections.Counter)
        self.docs = []
        df = collections.Counter()
        for baslik, t in ornekler:
            self.tam[katla(baslik)][t] += 1
            ws = set(jetonlar(baslik))
            self.docs.append((ws, t))
            df.update(ws)
        n = len(self.docs) or 1
        self.df = df
        self.idf = {w: math.log(n / (1 + c)) for w, c in df.items()}
        self.inv = collections.defaultdict(list)
        for i, (ws, _) in enumerate(self.docs):
            for w in ws:
                self.inv[w].append(i)
        self.norm = [math.sqrt(sum(self.idf[w] ** 2 for w in ws)) or 1 for ws, _ in self.docs]

    def tahmin(self, baslik, k=7):
        kk = katla(baslik)
        if kk in self.tam:
            return self.tam[kk].most_common(1)[0][0]
        ws = set(w for w in jetonlar(baslik) if w in self.idf)
        if not ws:
            return self.diger
        sc = collections.Counter()
        for w in ws:
            if self.df[w] > 3000:
                continue
            for i in self.inv[w]:
                sc[i] += self.idf[w] ** 2
        qn = math.sqrt(sum(self.idf[w] ** 2 for w in ws)) or 1
        oy = collections.Counter()
        for v, i in sorted(((v / (self.norm[i] * qn), i) for i, v in sc.items()), reverse=True)[:k]:
            oy[self.docs[i][1]] += v
        return oy.most_common(1)[0][0] if oy else self.diger


def main():
    D = oku_cekirdek(os.path.join(KAYNAK, 'cekirdek.js'))
    R0, F0, T, A = D['R'], D['F'], D['T'], D['A']
    CH = D['CH']
    taban_id = set(r[0].split('-', 1)[0] for r in R0)
    taban_sayfa = next(a[0] for a in D['stat'] if 'sayfa' in a[1])

    # ---- yeni raporlar
    yeni = []
    okunamayan = 0
    for yol in sorted(glob.glob(os.path.join(HAM, '*.json.gz'))):
        r = json.loads(gzip.decompress(open(yol, 'rb').read()).decode('utf-8'))
        if r['id'] in taban_id:
            continue
        # Bulgusu çıkarılamayan rapor "bulgu yok" gibi gösterilmez; yeniden okunana kadar yayına girmez.
        # (okuyucu sürümü 1, 2017 ve öncesinin düzenini tanımıyordu ve onları yanlışlıkla 'bulgusuz' işaretledi)
        if not r.get('bulgular') and not (r.get('durum') == 'bulgusuz' and r.get('kaynak', '').endswith('2')):
            okunamayan += 1
            continue
        yeni.append(r)
    yeni.sort(key=lambda r: (r.get('eklenme') or '', r['ad']))
    yeni_sayfa = sum(int(r.get('sayfa') or 0) for r in yeni)
    print('okunamayan', okunamayan, 'yeni rapor', len(yeni), 'sayfa', yeni_sayfa)

    # ---- konu modeli
    diger = next((i for i, t in enumerate(T) if t['t'] == 'Diğer tekil bulgular'), len(T) - 1)
    ornek = [[], []]
    for f in F0:
        ornek[R0[f[0]][3]].append((f[1], f[2]))
    M = [Model(ornek[0], diger), Model(ornek[1], diger)]
    model_tur = {0: M[0], 1: M[1], 2: M[0], 3: M[0]}

    # mevcut alt başlıklar (s0/s1) : (konu, s, katla(başlık)) → c indeksi
    alt = {}
    for i, t in enumerate(T):
        for s, x in enumerate(t['S'][:2]):
            if x:
                for ci, c in enumerate(x['c']):
                    alt.setdefault((i, s, katla(c[0])), ci)

    R = [list(r) for r in R0]
    yeniF = []  # (konu, s, grup anahtarı, başlık, ridx, sayfa, gövde, taban_c)
    yeni_ridx = []
    for r in yeni:
        tur = int(r['tur'])
        ridx = len(R)
        bs = [b for b in r.get('bulgular') or [] if (b.get('baslik') or '').strip()]
        R.append([r['id'] + '-' + r['slug'], r['ad'], int(r['yil'] or 0), tur, r.get('il') or '', len(bs)])
        yeni_ridx.append((ridx, (r.get('eklenme') or '')[:10]))
        for b in bs:
            t = model_tur[tur].tahmin(b['baslik'])
            k = katla(b['baslik'])
            tc = alt.get((t, tur, k)) if tur < 2 else None
            yeniF.append((t, tur, k, b['baslik'].strip(), ridx, int(b.get('sayfa') or 0), b.get('govde') or '', tc))

    yeniF.sort(key=lambda x: (x[0], x[1], -1 if x[7] is not None else 0, x[7] if x[7] is not None else 0, x[2], x[4]))
    F = [list(f) for f in F0]
    govde_yeni = []
    gruplar = collections.OrderedDict()  # (konu, s, anahtar/taban_c) → [başlangıç, adet, başlık, taban_c]
    for x in yeniF:
        j = len(F)
        F.append([x[4], x[3], x[0], x[5]])
        govde_yeni.append(x[6])
        anahtar = (x[0], x[1], ('c', x[7]) if x[7] is not None else ('k', x[2]))
        if anahtar not in gruplar:
            gruplar[anahtar] = [j, 0, x[3], x[7]]
        gruplar[anahtar][1] += 1

    # ---- sayımlar
    ad_tur = collections.defaultdict(set)
    ad_tur_son = collections.defaultdict(set)
    for r in R:
        ad_tur[r[3]].add(r[1])
        if r[2] >= SON_DONEM:
            ad_tur_son[r[3]].add(r[1])
    inst = [len(ad_tur[s]) for s in range(4)]
    inst_son = [len(ad_tur_son[s]) for s in range(4)]

    def kurum_say(araliklar):
        ks = set()
        for bas, n in araliklar:
            for j in range(bas, bas + n):
                ks.add(R[F[j][0]][1])
        return len(ks)

    yeni_c = collections.defaultdict(list)  # (konu, s) → yeni c girdileri
    ek_aralik = {}  # (konu, s, taban_c) → (bas, n)
    for (t, s, _), (bas, n, baslik, tc) in gruplar.items():
        if tc is not None:
            ek_aralik[(t, s, tc)] = (bas, n)
        else:
            yeni_c[(t, s)].append([baslik, bas, n, 0])

    konu_f = collections.defaultdict(list)
    for j, f in enumerate(F):
        konu_f[(f[2], R[f[0]][3])].append(j)

    for i, t in enumerate(T):
        S = []
        for s in range(4):
            js = konu_f.get((i, s), [])
            if not js:
                S.append(None)
                continue
            ks = set(R[F[j][0]][1] for j in js)
            kr = set(R[F[j][0]][1] for j in js if R[F[j][0]][2] >= SON_DONEM)
            c = []
            eski = t['S'][s] if s < 2 and s < len(t['S']) and t['S'][s] else None
            if eski:
                for ci, cc in enumerate(eski['c']):
                    e = ek_aralik.get((i, s, ci))
                    yeni_cc = [cc[0], cc[1], cc[2], 0] + ([e[0], e[1]] if e else [])
                    yeni_cc[3] = kurum_say([(cc[1], cc[2])] + ([e] if e else []))
                    c.append(yeni_cc)
            for cc in yeni_c.get((i, s), []):
                cc[3] = kurum_say([(cc[1], cc[2])])
                c.append(cc)
            # çok bulgulu alt başlıklar önce
            c.sort(key=lambda cc: -(cc[2] + (cc[5] if len(cc) > 5 else 0)) if not eski else 0)
            S.append({'p': yuzde(100 * len(ks) / inst[s]) if inst[s] else 0, 'r': yuzde(100 * len(kr) / inst_son[s]) if inst_son[s] else 0, 'n': len(js), 'k': len(ks), 'c': c})
        while S and S[-1] is None:
            S.pop()
        t['S'] = S

    for ai, a in enumerate(A):
        ks = [set() for _ in range(4)]
        n = 0
        tk = set(i for i, t in enumerate(T) if t['a'] == ai)
        for f in F:
            if f[2] in tk:
                n += 1
                ks[R[f[0]][3]].add(R[f[0]][1])
        a['n'] = n
        a['p'] = [yuzde(100 * len(ks[s]) / inst[s]) if inst[s] else 0 for s in range(4)]

    sayfa = taban_sayfa + yeni_sayfa
    bugun = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=3)))
    tarih = bugun.strftime('%d.%m.%Y')
    N = lambda n: f'{n:,}'.replace(',', '.')
    D['R'], D['F'], D['T'], D['A'] = R, F, T, A
    D['inst'] = inst
    D['SC'] = SC
    D['SC1'] = ['kurum', 'şirket', 'il özel idaresi', 'kurum']
    D['stat'] = [[len(R), 'denetim raporu'], [inst[0], 'belediye ve bağlı idare'], [inst[1], 'belediye şirketi']] + \
        ([[inst[2], 'il özel idaresi']] if inst[2] else []) + ([[inst[3], 'diğer kamu idaresi']] if inst[3] else []) + \
        [[len(F), 'bulgu, tam metniyle'], [len(D['M']), 'mevzuat metni'], [sayfa, 'rapor sayfası okundu'], [len(T) - 1, 'konu başlığı']]
    D['sub'] = f"{N(len(R))} rapor · {N(len(F))} bulgu · {N(sayfa)} sayfa · {N(len(D['M']))} mevzuat · son güncelleme {tarih}"
    D['tarama'] = f"Sayıştay sitesi her gün taranıyor; yeni rapor yayımlanınca bulguları kendiliğinden eklenir. Son güncelleme: {tarih}."
    D['yeni'] = [[i, d] for i, d in sorted(yeni_ridx, key=lambda x: x[1], reverse=True)[:40]]
    h = D['hakkinda']
    h = re.sub(r'<h2>Dosya güvenli mi\?</h2>.*?(?=<h2>)', '', h, flags=re.S)
    ek = (f"<h2>Güncelleme</h2><p>İlk derleme 3.235 belediye, bağlı idare ve belediye şirketi raporundan oluştu. Sonra il özel idareleri, "
          f"kalkınma ajansları, yatırım izleme ve koordinasyon başkanlıkları ile diğer kamu idarelerinin raporları da okundu. "
          f"Şu an <b>{N(len(R))}</b> rapor, <b>{N(len(F))}</b> bulgu ve <b>{N(sayfa)}</b> sayfa var. Sayıştay sitesi her gün kontrol edilir; "
          f"yeni yayımlanan raporun bulguları tam metniyle eklenir, yüzdeler yeniden hesaplanır.</p>"
          f"<p>Sonradan eklenen bulgular konu başlıklarına, ilk derlemedeki 51.783 başlıktan öğrenilen kelime modeliyle yerleştirilir; yanlış yere düşen olabilir.</p>")
    D['hakkinda'] = h + ek

    # ---- yazım
    if os.path.isdir(CIKTI):
        shutil.rmtree(CIKTI)
    vd = os.path.join(CIKTI, 'veri')
    os.makedirs(vd)
    ilk_yeni_parca = len(F0) // CH
    for yol in glob.glob(os.path.join(KAYNAK, '*.js')):
        ad = os.path.basename(yol)
        m = re.match(r'b(\d+)\.js$', ad)
        if ad == 'cekirdek.js' or (m and int(m.group(1)) >= ilk_yeni_parca):
            continue
        shutil.copy(yol, os.path.join(vd, ad))
    _, bas_parca = oku_js_parca(os.path.join(KAYNAK, f'b{ilk_yeni_parca}.js'))
    tum = bas_parca + govde_yeni
    for k in range(0, len(tum), CH):
        no = ilk_yeni_parca + k // CH
        yaz_js_parca(os.path.join(vd, f'b{no}.js'), f'b{no}', tum[k:k + CH])
    yaz_cekirdek(os.path.join(vd, 'cekirdek.js'), D)
    hz = hashlib.sha1(open(os.path.join(vd, 'cekirdek.js'), 'rb').read()).hexdigest()[:10]
    surum = {'surum': hz, 'sayfa': sayfa, 'esik': ESIK, 'hazir': sayfa >= ESIK, 'rapor': len(R), 'bulgu': len(F), 'yeniRapor': len(yeni),
             'guncelleme': bugun.isoformat(timespec='minutes')}
    json.dump(surum, open(os.path.join(vd, 'surum.json'), 'w'), ensure_ascii=False)
    open(os.path.join(CIKTI, '.nojekyll'), 'w').close()
    open(os.path.join(CIKTI, 'index.html'), 'w', encoding='utf-8').write(
        '<!doctype html><meta charset="utf-8"><title>Denetim Okyanusu</title><meta http-equiv="refresh" content="0;url=https://faturakaydi.com.tr/denetim-okyanusu/">'
        '<a href="https://faturakaydi.com.tr/denetim-okyanusu/">Denetim Okyanusu</a>')
    print(json.dumps(surum, ensure_ascii=False))


if __name__ == '__main__':
    main()
