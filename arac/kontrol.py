"""Sayıştay rapor listelerini tarar; ilk pakette ve okunanlarda olmayan raporları bulur.

ham/liste.json : görülen bütün raporlar (ilk görülme tarihiyle)
cikti/veri/kuyruk.json   : ilk taramada bulunan, henüz okunmamış raporlar (geçmiş yıllar)
cikti/veri/bekleyen.json : ilk taramadan SONRA yayımlanmış, henüz okunmamış raporlar (Netlify her gün okur)
"""
import datetime, glob, html, json, os, re, sys, time, urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from ortak import il_bul, katla, oku_cekirdek

KOK = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LISTE = os.path.join(KOK, 'ham', 'liste.json')
BASE = 'https://www.sayistay.gov.tr'
KATEGORILER = [  # (adres, tür)  tür None: ada göre belediye (0) / belediye şirketi (1)
    ('31-belediyeler---bagli-idareler', None),
    ('30-ozel-idareler', 2),
    ('33-kalkinma-ajanslari', 3),
    ('32-yatirim-izleme-ve-koordinasyon-baskanlikla', 3),
    ('10-diger-kamu-idareleri', 3),
    ('8-kamu-isletmeleri-genel-raporlari', 3),
    ('6-genel-butce-kapsamindaki-kamu-idareleri', 3),
]
UA = {'user-agent': 'Mozilla/5.0 (compatible; DenetimOkyanusu/1.0; +https://faturakaydi.com.tr/denetim-okyanusu/)'}


def getir(url):
    for d in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return r.read().decode('utf-8', 'replace')
        except Exception as e:
            print('hata', url, e, file=sys.stderr)
            time.sleep(5 * (d + 1))
    return None


def sirket_mi(ad):
    k = katla(ad)
    return bool(re.search(r'\bsirket|\ba s\b|\bltd\b|anonim|limited', k))


def liste_oku(h):
    out = []
    for m in re.finditer(r'<a[^>]+href="/reports/([A-Za-z0-9]{3,14})-([a-z0-9-]+)"[^>]*>([\s\S]*?)</a>', h):
        ad = re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', m.group(3)))).strip()
        if not ad or ad.lower() in ('indir', 'raporlar'):
            continue
        y = re.search(r'\s(20\d\d)$', ad)
        out.append((m.group(1), m.group(2), ad[:-5].strip() if y else ad, int(y.group(1)) if y else 0))
    sayfalar = [int(x) for x in re.findall(r'[?&]page=(\d+)', h)]
    return out, max(sayfalar) if sayfalar else 1


def main():
    simdi = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='minutes')
    L = json.load(open(LISTE)) if os.path.exists(LISTE) else {'son': '', 'ilkBitti': False, 'raporlar': {}}
    zorla = '--zorla' in sys.argv
    if not zorla and L['son'] and (datetime.datetime.fromisoformat(simdi) - datetime.datetime.fromisoformat(L['son'])).total_seconds() < 20 * 3600:
        print('liste yakın zamanda tarandı'); return yaz(L)
    ilk = not L['ilkBitti']
    hata = 0
    yil = datetime.date.today().year
    # ilk taramada bütün sayfalar; sonra her gün yalnız son iki yılın listeleri (yeni raporlar orada çıkar)
    filtreler = [''] if ilk else [f'yil={yil - 1}&', f'yil={yil}&']
    for kat, tur in KATEGORILER:
      for flt in filtreler:
        h = getir(f'{BASE}/reports/category/{kat}?{flt}page=1')
        if h is None:
            hata += 1; continue
        _, son = liste_oku(h)
        for p in range(1, son + 1):
            h = getir(f'{BASE}/reports/category/{kat}?{flt}page={p}') if p > 1 else h
            if h is None:
                hata += 1; continue
            for rid, slug, ad, yil in liste_oku(h)[0]:
                if rid in L['raporlar']:
                    continue
                t = tur if tur is not None else (1 if sirket_mi(ad) else 0)
                L['raporlar'][rid] = {'slug': slug, 'ad': ad, 'yil': yil, 'kat': kat, 'tur': t, 'il': il_bul(ad), 'ilk': simdi, 'ilkTarama': ilk}
            time.sleep(0.4)
        print(kat, son, 'sayfa', file=sys.stderr)
    L['son'] = simdi
    if ilk and not hata:
        L['ilkBitti'] = True
    json.dump(L, open(LISTE, 'w'), ensure_ascii=False, indent=0)
    print('görülen rapor', len(L['raporlar']), 'hata', hata)
    yaz(L)


def yaz(L):
    D = oku_cekirdek(os.path.join(KOK, 'kaynak', 'veri', 'cekirdek.js'))
    bilinen = set(r[0].split('-', 1)[0] for r in D['R'])
    bilinen |= set(os.path.basename(p)[:-8] for p in glob.glob(os.path.join(KOK, 'ham', 'r', '*.json.gz')))
    sira = {k: i for i, (k, _) in enumerate(KATEGORILER)}
    kuyruk, bekleyen = [], []
    for rid, r in L['raporlar'].items():
        if rid in bilinen:
            continue
        x = {'id': rid, 'slug': r['slug'], 'ad': r['ad'], 'yil': r['yil'], 'kat': r['kat'], 'tur': r['tur'], 'il': r['il']}
        (kuyruk if r['ilkTarama'] else bekleyen).append(x)
    kuyruk.sort(key=lambda x: (sira.get(x['kat'], 99), -x['yil'], x['ad']))
    bekleyen.sort(key=lambda x: (-x['yil'], x['ad']))
    vd = os.path.join(KOK, 'cikti', 'veri')
    os.makedirs(vd, exist_ok=True)
    json.dump({'raporlar': kuyruk}, open(os.path.join(vd, 'kuyruk.json'), 'w'), ensure_ascii=False)
    json.dump({'raporlar': bekleyen[:60]}, open(os.path.join(vd, 'bekleyen.json'), 'w'), ensure_ascii=False)
    print('kuyruk', len(kuyruk), 'bekleyen', len(bekleyen))


if __name__ == '__main__':
    main()
