/* Denetim Okyanusu motoru (Node ve tarayıcı): Sayıştay rapor listesini okur, rapor PDF'inden "BULGU LİSTESİ"ni
   bağımlılıksız bir PDF metin çıkarıcıyla ayıklar, bulgu başlıklarını anahtar kelimeyle konulara ayırır.
   Yapay zekâ kullanılmaz; PDF okunamazsa rapor "okunamadı" olarak işaretlenir. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DenetimMotor = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ================= PDF metin çıkarıcı ================= */
  const bin = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return s; };
  const u8of = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };

  async function pdfMetin(u8, inflate, opt) {
    opt = opt || {}; const maxSayfa = opt.maxSayfa || 30;
    const S = bin(u8), objs = new Map();
    // 1) düz nesneler
    const re = /(\d+)\s+(\d+)\s+obj\b/g; let m;
    while ((m = re.exec(S))) {
      const bas = m.index + m[0].length, son = S.indexOf('endobj', bas); if (son < 0) break;
      const govde = S.slice(bas, son); const si = govde.search(/stream\r?\n/);
      if (si >= 0 && /^\s*<</.test(govde)) {
        const dict = govde.slice(0, si); let ds = si + (govde[si + 6] === '\r' ? 8 : 7);
        let ham = govde.slice(ds); const es = ham.lastIndexOf('endstream'); if (es >= 0) ham = ham.slice(0, es).replace(/\r?\n$/, '');
        const lm = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict); if (lm && +lm[1] <= ham.length) ham = ham.slice(0, +lm[1]);
        objs.set(+m[1], { dict, ham });
      } else objs.set(+m[1], { dict: govde.trim() });
      re.lastIndex = son;
    }
    const akis = async (o) => {
      if (!o || o.ham == null) return '';
      if (o._acik != null) return o._acik;
      let d = o.ham;
      if (/\/FlateDecode/.test(o.dict)) { try { d = bin(await inflate(u8of(d))); } catch (e) { d = ''; } }
      else if (/\/Filter/.test(o.dict)) d = '';
      o._acik = d; return d;
    };
    // 2) nesne akışları (ObjStm)
    for (const [, o] of [...objs]) {
      if (o.ham == null || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
      const n = +(/\/N\s+(\d+)/.exec(o.dict) || [])[1], first = +(/\/First\s+(\d+)/.exec(o.dict) || [])[1]; if (!n) continue;
      const d = await akis(o), basl = d.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i < n; i++) { const no = basl[i * 2], off = basl[i * 2 + 1], nx = i + 1 < n ? basl[i * 2 + 3] : d.length - first; if (!objs.has(no)) objs.set(no, { dict: d.slice(first + off, first + nx).trim() }); }
    }
    const ref = (s) => { const r = /^\s*(\d+)\s+\d+\s+R/.exec(s || ''); return r ? +r[1] : null; };
    const getObj = (n) => objs.get(n);
    const dictOf = (v) => { const r = ref(v); return r != null ? (getObj(r) || {}).dict || '' : v || ''; };
    // sözlükten anahtar değeri (dengeli << >> ve [ ] ile)
    function anahtar(dict, k) {
      const i = dict.search(new RegExp('/' + k + '(?![A-Za-z0-9])')); if (i < 0) return null;
      let j = i + k.length + 1; while (/\s/.test(dict[j])) j++;
      if (dict.startsWith('<<', j)) { let d = 0, p = j; for (; p < dict.length; p++) { if (dict.startsWith('<<', p)) { d++; p++; } else if (dict.startsWith('>>', p)) { d--; p++; if (!d) break; } } return dict.slice(j, p + 1); }
      if (dict[j] === '[') { let d = 0, p = j; for (; p < dict.length; p++) { if (dict[p] === '[') d++; else if (dict[p] === ']') { d--; if (!d) break; } } return dict.slice(j, p + 1); }
      const r = /^(\d+\s+\d+\s+R|\/[^\s/<>\[\]()]+|[^\s/<>\[\]]+)/.exec(dict.slice(j)); return r ? r[1] : null;
    }
    // ToUnicode CMap
    const cmapCache = new Map();
    async function cmap(fontDict) {
      const tu = anahtar(fontDict, 'ToUnicode'), r = ref(tu); if (r == null) return null;
      if (cmapCache.has(r)) return cmapCache.get(r);
      const t = await akis(getObj(r)), map = new Map(); let iki = /<0000>\s*<FFFF>/i.test(t) || /begincodespacerange\s*<[0-9a-f]{4}>/i.test(t);
      const hx = (h) => { let s = ''; for (let i = 0; i + 3 < h.length + 0; i += 4) s += String.fromCharCode(parseInt(h.substr(i, 4), 16)); return h.length === 2 ? String.fromCharCode(parseInt(h, 16)) : s; };
      for (const b of t.match(/beginbfchar[\s\S]*?endbfchar/g) || []) { const rr = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g; let x; while ((x = rr.exec(b))) map.set(parseInt(x[1], 16), hx(x[2])); }
      for (const b of t.match(/beginbfrange[\s\S]*?endbfrange/g) || []) {
        const rr = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]+)>|\[([^\]]*)\])/g; let x;
        while ((x = rr.exec(b))) { const a = parseInt(x[1], 16), z = parseInt(x[2], 16); if (z - a > 5000) continue;
          if (x[4] != null) { const base = x[4]; for (let c = a; c <= z; c++) { const v = parseInt(base.slice(-4), 16) + (c - a); map.set(c, (base.length > 4 ? hx(base.slice(0, -4)) : '') + String.fromCharCode(v)); } }
          else { const arr = (x[5].match(/<([0-9a-fA-F]+)>/g) || []).map((y) => hx(y.slice(1, -1))); for (let c = a; c <= z; c++) map.set(c, arr[c - a] || ''); } }
      }
      const res = { map, iki }; cmapCache.set(r, res); return res;
    }
    // sayfa ağacı
    const sayfalar = [];
    const kat = (getObj(ref(anahtar((([...objs.values()].find((o) => /\/Type\s*\/Catalog/.test(o.dict)) || {}).dict || ''), 'Pages'))) || {}).dict;
    const gez = (d, mirasRes, derin) => {
      if (!d || derin > 30 || sayfalar.length >= maxSayfa) return;
      const res = anahtar(d, 'Resources') || mirasRes;
      if (/\/Type\s*\/Pages/.test(d)) { const kids = anahtar(d, 'Kids') || ''; for (const k of kids.match(/\d+\s+\d+\s+R/g) || []) gez((getObj(ref(k)) || {}).dict, res, derin + 1); }
      else if (/\/Type\s*\/Page\b/.test(d)) sayfalar.push({ d, res });
    };
    gez(kat, null, 0);
    let out = '';
    for (const sf of sayfalar) {
      const resD = dictOf(sf.res), fontD = dictOf(anahtar(resD, 'Font') || ''), fontlar = {};
      for (const fm of (fontD.match(/\/([^\s/<>\[\]]+)\s+(\d+\s+\d+\s+R)/g) || [])) { const p = /\/([^\s/<>\[\]]+)\s+(\d+\s+\d+\s+R)/.exec(fm); fontlar[p[1]] = await cmap(dictOf(p[2])); }
      const c = anahtar(sf.d, 'Contents') || ''; let icerik = '';
      for (const rr of c.match(/\d+\s+\d+\s+R/g) || []) { const o = getObj(ref(rr)); if (o && o.ham == null && /^\s*\[/.test(o.dict)) { for (const r2 of o.dict.match(/\d+\s+\d+\s+R/g) || []) icerik += (await akis(getObj(ref(r2)))) + '\n'; } else icerik += (await akis(o)) + '\n'; }
      out += icerikMetni(icerik, fontlar) + '\n\f\n';
    }
    return out;
  }

  // içerik akışı → metin. Satır değişimi metin matrisinin y'sinden izlenir (BT sıfırlar; Td/TD/Tm/T*/'/" günceller).
  function icerikMetni(s, fontlar) {
    let out = '', font = null, i = 0, ly = 0, TL = 0, sonY = null; const st = [];
    const kod = (str) => { const f = font; let r = ''; if (f && f.iki) { for (let k = 0; k + 1 < str.length; k += 2) { const c = (str.charCodeAt(k) << 8) | str.charCodeAt(k + 1); r += f.map.has(c) ? f.map.get(c) : ''; } } else for (let k = 0; k < str.length; k++) { const c = str.charCodeAt(k); r += f && f.map.has(c) ? f.map.get(c) : String.fromCharCode(c); } return r; };
    const yaz = (t) => { if (sonY != null && Math.abs(ly - sonY) > 1.5) { if (!out.endsWith('\n')) out += '\n'; } sonY = ly; out += t; };
    const num = (k) => { const x = st[st.length - k]; return x && x.v != null ? x.v : 0; };
    while (i < s.length) {
      const ch = s[i];
      if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f' || ch === '\0') { i++; continue; }
      if (ch === '%') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
      if (ch === '(') { let d = 1, r = ''; i++; while (i < s.length && d) { const c = s[i]; if (c === '\\') { const n = s[i + 1]; const e = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }; if (e[n] != null) { r += e[n]; i += 2; continue; } if (/[0-7]/.test(n)) { const o = /^[0-7]{1,3}/.exec(s.slice(i + 1, i + 4))[0]; r += String.fromCharCode(parseInt(o, 8)); i += 1 + o.length; continue; } if (n === '\r' || n === '\n') { i += n === '\r' && s[i + 2] === '\n' ? 3 : 2; continue; } i++; continue; } if (c === '(') d++; else if (c === ')') { d--; if (!d) { i++; break; } } r += c; i++; } st.push({ s: r }); continue; }
      if (ch === '<' && s[i + 1] !== '<') { const e = s.indexOf('>', i); let hx = s.slice(i + 1, e).replace(/\s/g, ''); if (hx.length % 2) hx += '0'; let r = ''; for (let k = 0; k < hx.length; k += 2) r += String.fromCharCode(parseInt(hx.substr(k, 2), 16)); st.push({ s: r }); i = e + 1; continue; }
      if (ch === '<' || ch === '>') { i += 2; continue; }
      if (ch === '[') { st.push({ a: true }); i++; continue; }
      if (ch === ']') { const arr = []; while (st.length && !st[st.length - 1].a) arr.unshift(st.pop()); st.pop(); st.push({ arr }); i++; continue; }
      if (ch === '/') { const m = /^\/[^\s/<>\[\]()%{}]*/.exec(s.slice(i, i + 128)); st.push({ n: m[0].slice(1) }); i += m[0].length; continue; }
      const m = /^[^\s/<>\[\]()%{}]+/.exec(s.slice(i, i + 64)); if (!m) { i++; continue; } i += m[0].length; const t = m[0];
      if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) { st.push({ v: +t }); continue; }
      switch (t) {
        case 'BI': { const e = s.indexOf('EI', i); i = e < 0 ? s.length : e + 2; break; }
        case 'BT': ly = 0; break;
        case 'Tf': { const nm = st.length >= 2 ? st[st.length - 2].n : null; font = nm && fontlar[nm] !== undefined ? fontlar[nm] : null; break; }
        case 'TL': TL = num(1); break;
        case 'Td': ly += num(1); break;
        case 'TD': ly += num(1); TL = -num(1); break;
        case 'Tm': ly = num(1); break;
        case 'T*': ly -= TL; break;
        case 'Tj': case "'": case '"': { const x = st[st.length - 1]; if (t !== 'Tj') ly -= TL; if (x && x.s != null) yaz(kod(x.s)); break; }
        case 'TJ': { const x = st[st.length - 1]; let r = ''; if (x && x.arr) for (const e of x.arr) { if (e.s != null) r += kod(e.s); else if (e.v != null && e.v < -180 && !r.endsWith(' ')) r += ' '; } yaz(r); break; }
      }
      st.length = 0;
    }
    return out;
  }

  /* ================= bulgu ayıklama ================= */
  const trUp = (s) => String(s || '').toLocaleUpperCase('tr-TR');
  const sade = (s) => trUp(s).replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C').replace(/Â/g, 'A').replace(/Î/g, 'I').replace(/Û/g, 'U');
  function bulgulariAyikla(metin) {
    const satirlar = String(metin || '').replace(/\u00a0/g, ' ').replace(/[\u2010-\u2013]/g, '-').split(/\n+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x && x !== '\f');
    const S = satirlar.map(sade), sik = new Map();
    S.forEach((x) => sik.set(x, (sik.get(x) || 0) + 1));
    let bas = S.findIndex((x) => /^BULGU LISTESI/.test(x));
    if (bas < 0) bas = S.findIndex((x) => /^A\.\s*DENETIM GORUSUNUN DAYANA/.test(x)) - 1;
    if (bas < -1) return { bulgular: [], bulunamadi: true };
    const out = []; let tur = 'B', cur = null, bitti = false;
    const temiz = (t) => t.replace(/\s*\.{3,}.*$/, '').replace(/\s+\d{1,3}$/, '').replace(/\s+/g, ' ').trim();
    for (let i = bas + 1; i < satirlar.length && !bitti; i++) {
      const x = S[i], ham = satirlar[i];
      if (/^(\d+\.\s*)?KAMU IDARESI HAKKINDA BILGI|^1\.\s*KAMU IDARESI|^DENETLENEN KAMU IDARESININ SORUMLULUGU|^SAYISTAYIN SORUMLULUGU|^DENETIM GORUSU$/.test(x) && out.length) { bitti = true; break; }
      if (/^T\.?C\.? SAYISTAY BASKANLIGI|SAYISTAY (DUZENLILIK )?DENETIM RAPORU\s*\d*$|^\d+$|^SAYFA\b/.test(x) || (sik.get(x) >= 3 && !/^\d{1,3}[.)]\s/.test(x))) continue;
      if (/^A\.\s*DENETIM GORUSUNUN DAYANA/.test(x)) { if (cur) { out.push(cur); cur = null; } tur = 'A'; continue; }
      if (/^B\.\s*(DIGER BULGULAR|DENETIM GORUSUNU ETKILEMEYEN)/.test(x)) { if (cur) { out.push(cur); cur = null; } tur = 'B'; continue; }
      if (/HERHANGI BIR (DENETIM )?BULGU(SU)? TESPIT EDILMEMISTIR/.test(x)) continue;
      const m = /^(\d{1,3})[.)]\s+(.+)$/.exec(ham);
      if (m) { if (cur) out.push(cur); cur = { no: +m[1], tur, baslik: m[2] }; continue; }
      if (cur && /^[a-zçğıöşüA-ZÇĞİÖŞÜ(“"'0-9]/.test(ham) && cur.baslik.length < 400 && !/^[A-Z]\.\s/.test(ham)) cur.baslik += ' ' + ham;
    }
    if (cur) out.push(cur);
    const bulgular = out.map((b) => ({ ...b, baslik: temiz(b.baslik) })).filter((b) => b.baslik.length > 8 && b.baslik.length < 450);
    // aynı numara iki kez (içindekiler + liste) gelirse ilki kalır
    const gor = new Set(), tekil = []; for (const b of bulgular) { const k = b.tur + b.no; if (!gor.has(k)) { gor.add(k); tekil.push(b); } }
    return { bulgular: tekil };
  }

  /* ================= konu sınıflama ================= */
  // Anahtar kelimeler sade (aksansız, büyük harf) metne uygulanır; ilk eşleşen konu alınır.
  const KONU_SIRKET = [
    ['ihale', /IHALE|DOGRUDAN TEMIN|ALIM(LAR)?IN|ALIMI|HIZMET ALIM|MAL ALIM|YAPIM IS|PARASAL LIMIT|MUAYENE VE KABUL|YASAKLI|TEKLIF|SATIN AL|4734|ISTISNA/],
    ['izin', /YILLIK (UCRETLI )?IZIN/],
    ['yanodeme', /SAGLIK SIGORTA|HUZUR HAKK|GUNDELI|YEME-ICME|YEME ICME|PROMOSYON|TEMSIL|AGIRLAMA|MURAHHAS|IKRAMIYE|YAN ODEME|SOSYAL YARDIM|AVANS|KREDI KARTI|PRIM ODEME|ASGARI UCRET DESTE|HARCIRAH|YEMEK BEDEL|ULASIM BEDEL|GIYIM/],
    ['karsilik', /KARSILIK|KIDEM TAZMINAT|DAVA/],
    ['muhasebe', /HESAB(I|IN)|HESAPLAR|DEFTER|KAYIT|KAYD|MUHASEBE|ENVANTER|AMORTISMAN|STOK|DEMIRBAS|MALI TABLO|BILANCO|TEKDUZEN|YEVMIYE|SINIFLANDIR|DEGERLE|REESKONT|KUR FARK/],
    ['sermaye', /YEDEK AKCE|IC KONTROL|SERMAYE|GENEL KURUL|YONETIM KURULU|ESAS SOZLESME|ORTAKLI|BORCA BATIK|DENETIM KURULU|YONERGE/],
    ['iscialimi', /ISKUR|ISE ALIM|PERSONEL ALIM|ISCI GECIS|ISCI ALIM|GOREVLENDIR|IS SOZLESME|TOPLU IS SOZLESME|ISTIHDAM|PERSONEL|ISCI|KADRO|UNVAN/],
    ['vergi', /VERGI|KDV|SGK|SOSYAL GUVENLIK|STOPAJ|DAMGA|BEYAN|GECIKME|TEVKIFAT|KURUMLAR/],
    ['alacak', /ALACAK|TAHSIL|VADE FARK|TEMERRUT|ICRA/],
    ['borclanma', /BORCU YOKTUR|CEK|BORCLAN|KREDI|BANKA|NAKIT|FINANSAL KIRALAMA|TEMINAT|DEPOZITO|KASA/],
    ['harcama', /PARA CEZA|CEZALARI|KAPSAMINA GIRMEYEN|BAGIS|RUHSAT|ARAC|SPONSOR|KULUP|BEDELSIZ|BILABEDEL|TAHSIS|SOSYAL TESIS/],
    ['fazlacalisma', /FAZLA CALISMA|FAZLA MESAI|270 SAAT/],
    ['butce', /BUTCE|FINANSAL PLAN|YATIRIM PROGRAM/],
    ['seffaflik', /INTERNET SITE|FAALIYET RAPOR|SEFFAF|YAYIMLAN|BILGI EDINME|RAPORLA/],
    ['belediye', /BELEDIYE|MUVAFAKAT|KIRA|KIRALA|TASINMAZ/],
    ['harcama', /GIDER|HARCAMA|ODEME/],
  ];
  const KONU_BELEDIYE = [
    ['gelir', /GELIR|TAHAKKUK|TAHSIL|HARC|VERGI|UCRET TARIFE|GECIS HAKKI|ILAN VE REKLAM|KDV|ECRIMISIL|KIRA BEDEL/],
    ['personel', /YILLIK (UCRETLI )?IZIN|SOSYAL DENGE|PERSONEL|ISCI|MEMUR|FAZLA CALISMA|SOZLESMELI|KADRO|GOREVLENDIR|NORM KADRO|HARCIRAH/],
    ['tasinmaz', /TASINMAZ|CINS TASHIH|TAPU|IMAR|ARSA|KIRAYA VER|TAHSIS|ENVANTER/],
    ['ihale', /IHALE|DOGRUDAN TEMIN|ALIM|PARASAL LIMIT|YAPIM IS|HAKEDIS|SOZLESME|SATIN AL/],
    ['muhasebe', /HESAB|HESAP|DEFTER|KAYIT|KAYD|MUHASEBE|AMORTISMAN|MALI TABLO|TASINIR|BILANCO|SINIFLANDIR|DEGERLE/],
    ['hizmet', /SU SAYAC|KAYIP|KACAK|IMAR PROGRAM|YANGIN|OTOPARK|HAYVAN|ATIK|COP|ULASIM|PARK|ACIL DURUM|AFET/],
    ['ickontrol', /BUTCE|STRATEJIK PLAN|PERFORMANS|IC KONTROL|SIGORTA|FAALIYET RAPOR/],
    ['emanet', /EMANET|BORC|ILAM|ICRA|EMANETLER/],
  ];
  const KONU_ADLARI = {
    sirket: { ihale: 'İhale ve alım usulleri', izin: 'Yıllık ücretli izinler', yanodeme: 'Yan ödemeler, sağlık sigortası, huzur hakkı', karsilik: 'Karşılıkların ayrılmaması', muhasebe: 'Muhasebe kayıtları, defterler', sermaye: 'Sermaye, genel kurul, yönetim organları', iscialimi: 'İşçi alımı ve iş hukuku', vergi: 'Vergi, SGK ve yasal yükümlülükler', alacak: 'Alacak takibi ve tahsilat', borclanma: 'Borçlanma, çek, nakit, banka', harcama: 'Bağış, ruhsat, araç kullanımı', fazlacalisma: 'Fazla çalışma sınırı', butce: 'Şirket bütçesi ve finansal planlama', seffaflik: 'Şeffaflık ve raporlama', belediye: 'Belediye ile ilişkiler', diger: 'Diğer' },
    belediye: { gelir: 'Gelirlerin tahakkuk ve tahsili', personel: 'Yıllık izin, sosyal denge, personel', tasinmaz: 'Taşınmaz yönetimi', ihale: 'Satın alma ve ihale', muhasebe: 'Muhasebe kayıtları ve defterler', hizmet: 'Hizmet ve altyapı', ickontrol: 'Bütçe, iç kontrol, raporlama', emanet: 'Emanetler, borç ödemeleri, ilamlar', diger: 'Diğer' },
  };
  const sirketMi = (ad) => /SIRKET|A\.S\.|LTD|ANONIM|LIMITED|TICARET/.test(sade(ad));
  const tur = (ad) => (sirketMi(ad) ? 'sirket' : 'belediye');
  function konuBul(baslik, t) { const s = sade(baslik); for (const [k, rx] of (t === 'sirket' ? KONU_SIRKET : KONU_BELEDIYE)) if (rx.test(s)) return k; return 'diger'; }

  /* ================= Sayıştay liste sayfası ================= */
  const BASE = 'https://www.sayistay.gov.tr';
  const KATEGORI = '/reports/category/31-belediyeler---bagli-idareler';
  const dec = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  function listeParse(html) {
    const out = [], re = /<a[^>]+href="(\/reports\/([A-Za-z0-9]{3,14})-([a-z0-9-]+))"[^>]*>([\s\S]*?)<\/a>/g; let m;
    while ((m = re.exec(html))) {
      const ad = dec(m[4]); if (!ad || /^(indir|raporlar)$/i.test(ad)) continue;
      const ym = /\s(20\d\d)$/.exec(ad);
      out.push({ id: m[2], slug: m[3], ad: ym ? ad.slice(0, -5).trim() : ad, yil: ym ? +ym[1] : null, url: BASE + m[1], pdf: BASE + '/reports/download/' + m[2] + '-' + m[3] });
    }
    const sp = [...html.matchAll(/[?&]page=(\d+)/g)].map((x) => +x[1]); const sonSayfa = sp.length ? Math.max(...sp) : 1;
    const g = new Set(); return { raporlar: out.filter((r) => (g.has(r.id) ? false : g.add(r.id))), sonSayfa };
  }

  /* ================= istatistik ================= */
  function istatistik(raporlar) {
    const yillar = {};
    for (const r of raporlar) {
      if (r.durum !== 'ok' || !r.yil) continue;
      const t = r.tur, y = (yillar[r.yil] = yillar[r.yil] || { sirket: { rapor: 0, bulgu: 0, konu: {} }, belediye: { rapor: 0, bulgu: 0, konu: {} } })[t];
      y.rapor++; y.bulgu += r.bulgular.length;
      const ks = new Set(r.bulgular.map((b) => b.konu)); ks.forEach((k) => { y.konu[k] = (y.konu[k] || 0) + 1; });
    }
    return yillar;
  }

  return { dec, pdfMetin, icerikMetni, bulgulariAyikla, konuBul, tur, sirketMi, listeParse, istatistik, KONU_ADLARI, BASE, KATEGORI, sade };
});
