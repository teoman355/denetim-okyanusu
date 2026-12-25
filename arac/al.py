"""faturakaydi.com.tr/api/okyanus'tan yeni okunan raporları çeker, ham/r altına yazar."""
import gzip, json, os, sys, time, urllib.error, urllib.request, urllib.parse

KOK = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HAM = os.path.join(KOK, 'ham', 'r')
SON = os.path.join(KOK, 'ham', 'son.txt')
API = os.environ.get('OKYANUS_API', 'https://faturakaydi.com.tr/api/okyanus')


def getir(url):
    for deneme in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'user-agent': 'okyanus-derleyici/1.0'}), timeout=120) as r:
                return json.loads(r.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                print('API henüz yok (404)', file=sys.stderr)
                return {}
            print('hata', e, file=sys.stderr)
            time.sleep(10 * (deneme + 1))
        except Exception as e:
            print('hata', e, file=sys.stderr)
            time.sleep(10 * (deneme + 1))
    raise SystemExit('API okunamadı')


def main():
    os.makedirs(HAM, exist_ok=True)
    son = open(SON).read().strip() if os.path.exists(SON) else ''
    toplam = 0
    while True:
        d = getir(API + '?' + urllib.parse.urlencode({'sonra': son, 'limit': 25}))
        for x in d.get('raporlar', []):
            r = x['data']
            r['eklenme'] = r.get('eklenme') or x['updated']
            open(os.path.join(HAM, r['id'] + '.json.gz'), 'wb').write(gzip.compress(json.dumps(r, ensure_ascii=False).encode('utf-8'), 9, mtime=0))
            son = max(son, x['updated'])
            toplam += 1
        if not d.get('devam'):
            break
    open(SON, 'w').write(son)
    print('alınan rapor', toplam, 'son', son)


if __name__ == '__main__':
    main()
