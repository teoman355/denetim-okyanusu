"""Denetim Okyanusu ortak yardımcılar."""
import base64, gzip, json, math, re, unicodedata

FOLD = str.maketrans({'ı': 'i', 'î': 'i', 'ş': 's', 'ç': 'c', 'ğ': 'g', 'ö': 'o', 'ü': 'u', 'û': 'u', 'â': 'a'})


def kucuk(s):
    s = str(s or '').replace('I', 'ı').replace('İ', 'i')
    return s.lower()


def katla(s):
    """Türkçe harfleri sadeleştirip küçült, noktalamayı boşluğa çevir."""
    s = kucuk(s).translate(FOLD)
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def yuzde(v):
    """Uygulamadaki yuvarlama: 1'in altı tek ondalık, üstü tam sayı."""
    if v < 1:
        r = math.floor(v * 10 + 0.5) / 10
        return int(r) if r == int(r) else r
    return int(math.floor(v + 0.5))


def oku_js_parca(yol):
    """OK("b5","<base64 gzip json>") biçimindeki parçayı çöz."""
    s = open(yol, encoding='utf-8').read()
    m = re.match(r'OK\("([^"]+)","([^"]+)"\)', s.strip())
    return m.group(1), json.loads(gzip.decompress(base64.b64decode(m.group(2))).decode('utf-8'))


def yaz_js_parca(yol, ad, veri):
    b = base64.b64encode(gzip.compress(json.dumps(veri, ensure_ascii=False, separators=(',', ':')).encode('utf-8'), 9, mtime=0)).decode()
    open(yol, 'w', encoding='utf-8').write(f'OK("{ad}","{b}")')


def oku_cekirdek(yol):
    s = open(yol, encoding='utf-8').read().strip()
    assert s.startswith('window.D=')
    return json.loads(s[len('window.D='):].rstrip(';'))


def yaz_cekirdek(yol, D):
    open(yol, 'w', encoding='utf-8').write('window.D=' + json.dumps(D, ensure_ascii=False, separators=(',', ':')) + ';')


ILLER = ['ADANA', 'ADIYAMAN', 'AFYONKARAHİSAR', 'AĞRI', 'AMASYA', 'ANKARA', 'ANTALYA', 'ARTVİN', 'AYDIN', 'BALIKESİR', 'BİLECİK', 'BİNGÖL', 'BİTLİS', 'BOLU', 'BURDUR', 'BURSA', 'ÇANAKKALE', 'ÇANKIRI', 'ÇORUM', 'DENİZLİ', 'DİYARBAKIR', 'EDİRNE', 'ELAZIĞ', 'ERZİNCAN', 'ERZURUM', 'ESKİŞEHİR', 'GAZİANTEP', 'GİRESUN', 'GÜMÜŞHANE', 'HAKKARİ', 'HATAY', 'ISPARTA', 'MERSİN', 'İSTANBUL', 'İZMİR', 'KARS', 'KASTAMONU', 'KAYSERİ', 'KIRKLARELİ', 'KIRŞEHİR', 'KOCAELİ', 'KONYA', 'KÜTAHYA', 'MALATYA', 'MANİSA', 'KAHRAMANMARAŞ', 'MARDİN', 'MUĞLA', 'MUŞ', 'NEVŞEHİR', 'NİĞDE', 'ORDU', 'RİZE', 'SAKARYA', 'SAMSUN', 'SİİRT', 'SİNOP', 'SİVAS', 'TEKİRDAĞ', 'TOKAT', 'TRABZON', 'TUNCELİ', 'ŞANLIURFA', 'UŞAK', 'VAN', 'YOZGAT', 'ZONGULDAK', 'AKSARAY', 'BAYBURT', 'KARAMAN', 'KIRIKKALE', 'BATMAN', 'ŞIRNAK', 'BARTIN', 'ARDAHAN', 'IĞDIR', 'YALOVA', 'KARABÜK', 'KİLİS', 'OSMANİYE', 'DÜZCE']
_IL_K = sorted(((katla(i), i) for i in ILLER), key=lambda x: -len(x[0]))


def il_bul(ad):
    k = katla(ad)
    for kk, il in _IL_K:
        if k == kk or k.startswith(kk + ' '):
            return il
    if k.startswith('afyon '):
        return 'AFYONKARAHİSAR'
    if k.startswith('icel '):
        return 'MERSİN'
    return ''
