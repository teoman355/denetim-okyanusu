/* Denetim Okyanusu rapor okuyucu (Node ve tarayıcı). DenetimMotor'un PDF metin çıkarıcısını kullanır:
   bütün sayfaları okur, BULGU LİSTESİ'ni ve her bulgunun tam metnini (gövde) sayfa numarasıyla çıkarır. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./denetim.js'));
  else root.OkyanusMotor = factory(root.DenetimMotor);
})(typeof self !== 'undefined' ? self : this, function (D) {
  'use strict';
  const sade = D.sade;
  const harf = (s) => sade(s).replace(/[^A-Z0-9]+/g, '');

  async function raporOku(u8, inflate) {
    const metin = harfDuzelt(await D.pdfMetin(u8, inflate, { maxSayfa: 3000 }));
    const sayfalar = metin.split('\f');
    if (sayfalar.length && !sayfalar[sayfalar.length - 1].trim()) sayfalar.pop();
    const sayfa = sayfalar.length;
    const liste = D.bulgulariAyikla(metin);
    const harfSay = metin.replace(/\s+/g, '').length;
    if (!liste.bulgular.length) {
      // 2017 ve öncesi düzen: liste yok, gövdede "BULGU 1: Başlık"
      const eski = eskiAyikla(sayfalar);
      if (eski.length) return { sayfa, bulgular: eski, eslesen: eski.length, durum: 'ok', duzen: 'eski' };
      // "bulgusuz" yalnız raporda açıkça yazıyorsa; aksi halde okunamamış sayılır
      const yok = /HERHANGI BIR (DENETIM )?(BULGU|TESPIT|HUSUS)[A-Z]* (TESPIT EDILMEMISTIR|BULUNMAMAKTADIR|RASTLANMAMISTIR|YER VERILMEMISTIR)|BULGU(YA)? (YER VERILMEMISTIR|RASTLANMAMISTIR)/.test(sade(metin).replace(/\s+/g, ' '));
      return { sayfa, bulgular: [], durum: yok ? 'bulgusuz' : harfSay < sayfa * 200 ? 'taranmis' : 'listeyok' };
    }
    const govde = govdeAyikla(sayfalar, liste.bulgular);
    return { sayfa, bulgular: govde.bulgular, eslesen: govde.eslesen, durum: 'ok' };
  }

  // eski PDF yazı tiplerindeki bozuk Türkçe harfleri düzelt
  const OZEL = { 'ø': 'İ', 'Õ': 'ı', 'ú': 'ş', 'ù': 'Ş', '÷': 'ğ', 'ö': 'Ğ', d: 'Ç' };
  function harfDuzelt(t) {
    return String(t).replace(/\u0000([\s\S])/g, (m, c) => OZEL[c] || (c.charCodeAt(0) >= 3 && c.charCodeAt(0) <= 0x5d ? String.fromCharCode(c.charCodeAt(0) + 29) : c))
      .replace(/Ġ/g, 'İ').replace(/ġ/g, 'Ş').replace(/Ģ/g, 'ş').replace(/ģ/g, 'ş');
  }

  const KUCUK = new Set(['ve', 'ile', 'için', 'veya', 'ya', 'da', 'de', 'dair', 'olan', 'olarak', 'gibi', 'bu', 'bir', 'sayılı', 'nci', 'ncı', 'üncü', 'uncu', 'inci', 'ıncı']);
  function baslikDevami(t) {
    const w = t.split(' ').filter((x) => /[A-Za-zÇĞİÖŞÜçğıöşü]/.test(x)); if (!w.length || t.length > 130) return false;
    const say = w.filter((x) => !KUCUK.has(x.toLocaleLowerCase('tr-TR').replace(/[^a-zçğıöşü]/g, '')));
    return say.length ? say.filter((x) => /^[^a-zçğıöşüA-ZÇĞİÖŞÜ]*[A-ZÇĞİÖŞÜ]/.test(x) || /^\d/.test(x)).length / say.length >= 0.8 : true;
  }
  function eskiAyikla(sayfalar) {
    const L = satirlar(sayfalar), out = []; let tur = 'A', cur = null; const no = { A: 0, B: 0 };
    const kapat = () => { if (cur) { cur.govde = paragraf(cur.s).slice(0, 40000); delete cur.s; if (cur.baslik.length > 8 && cur.govde.length > 60) { cur.no = ++no[cur.tur]; out.push(cur); } } cur = null; };
    for (let i = 0; i < L.length; i++) {
      const { t, k, p } = L[i];
      if (/\.{5,}|…{2,}/.test(t)) continue; // içindekiler
      if (/^\d{1,2}\.\s*DENETIM GORUSUNUN DAYANA/.test(k)) { kapat(); tur = 'A'; continue; }
      if (/^\d{1,2}\.\s*DENETIM GORUSUNU ETKILEMEYEN/.test(k)) { kapat(); tur = 'B'; continue; }
      if (/^\d{1,2}\.\s*(DENETIM GORUSU|EKLER)\b/.test(k) || /^EK(LER)?\s*[-:]?\s*\d*\s*:?$/.test(k)) { kapat(); tur = 'B'; continue; }
      const m = /^BULGU\s*(?:NO\s*:?\s*)?\d{1,3}\s*[:.)\-]\s*(.*)$/i.exec(t);
      if (m) {
        kapat(); let b = m[1].trim(), j = i;
        while (j + 1 < L.length && b.length < 420 && (!/\.$/.test(b) || /A\.\s?Ş\.$/.test(b)) && !(/m[ae]s[ıi]$/.test(b) && !/^(ve|ile|veya|ya da)\b/i.test(L[j + 1].t)) && (!b || baslikDevami(L[j + 1].t)) && !/^BULGU\s*\d/.test(L[j + 1].k)) { j++; b = (b + ' ' + L[j].t).trim(); if (L[j].t.length < 45) break; }
        cur = { no: 0, tur, baslik: b.replace(/\s+/g, ' ').replace(/[.\s]+$/, '').slice(0, 450), sayfa: p, s: [] }; i = j; continue;
      }
      if (cur) cur.s.push(t);
    }
    kapat(); return out;
  }

  // satırlar: [{t, p}] ; tekrar eden üst/alt bilgi satırları ve sayfa numaraları atılır
  function satirlar(sayfalar) {
    const L = [], sik = new Map();
    sayfalar.forEach((s, i) => {
      const gor = new Set();
      for (const ham of s.split('\n')) { const t = ham.replace(/\s+/g, ' ').trim(); if (!t) continue; L.push({ t, p: i + 1, k: sade(t) }); if (t.length < 140 && !gor.has(t)) { gor.add(t); sik.set(t, (sik.get(t) || 0) + 1); } }
    });
    const esik = Math.max(3, Math.floor(sayfalar.length * 0.3));
    return L.filter((x) => !(sik.get(x.t) >= esik) && !/^(-\s*)?\d{1,3}(\s*-)?$/.test(x.t) && !/^SAYFA \d+/.test(x.k) && !/^T\.?C\.? SAYISTAY BASKANLIGI \d{5}|E-POSTA: SAYISTAY@|^HTTPS?:\/\/WWW\.SAYISTAY/.test(x.k));
  }

  function govdeAyikla(sayfalar, liste) {
    const L = satirlar(sayfalar);
    // listenin bittiği yer: "BULGU LİSTESİ"nden sonra ilk "KAMU İDARESİ HAKKINDA BİLGİ" başlığı (ya da 1. bölüm)
    let bas = L.findIndex((x) => /^BULGU LISTESI/.test(x.k)); if (bas < 0) bas = 0;
    let i0 = L.findIndex((x, i) => i > bas && /^(1\.\s*)?KAMU IDARESI HAKKINDA BILGI/.test(x.k) && !/\.{4,}/.test(x.t)); if (i0 < 0) i0 = bas + 1;
    const basliklar = [];
    let cur = i0;
    const bolumBasi = (k) => /^([A-Z]\.\s*)?(DENETIM GORUSUNUN DAYANA|DIGER BULGULAR|DENETIM GORUSUNU ETKILEMEYEN)|^(\d+\.\s*)?DENETIM BULGULARI$|^BULGULAR$/.test(k);
    for (const b of liste) {
      const hedef = harf(b.baslik).slice(0, 45); let bulundu = -1, son = -1;
      for (let i = cur; i < L.length && bulundu < 0; i++) {
        const m = new RegExp('^(BULGU\\s*)?' + b.no + '\\s*[.):\\-]\\s*(.*)$').exec(L[i].k);
        if (!m) continue;
        let acc = harf(m[2]), j = i;
        while (acc.length < hedef.length && j + 1 < L.length && j < i + 5) { j++; acc += harf(L[j].t); }
        if (acc.startsWith(hedef) || (hedef.length > 20 && acc.slice(0, 30) === hedef.slice(0, 30))) {
          // başlığın kapladığı satırlar
          const tam = harf(b.baslik); let a2 = harf(m[2]); son = i;
          while (a2.length < tam.length && son + 1 < L.length && son < i + 8 && tam.startsWith(a2 + harf(L[son + 1].t).slice(0, 5))) { son++; a2 += harf(L[son].t); }
          bulundu = i;
        }
      }
      basliklar.push({ b, i: bulundu, son });
      if (bulundu >= 0) cur = son + 1;
    }
    const bulunan = basliklar.filter((x) => x.i >= 0);
    const out = basliklar.map((x) => {
      if (x.i < 0) return { no: x.b.no, tur: x.b.tur, baslik: x.b.baslik, sayfa: 0, govde: '' };
      const sonraki = bulunan.find((y) => y.i > x.i);
      let bitis = sonraki ? sonraki.i : L.length;
      const satir = [];
      for (let i = x.son + 1; i < bitis; i++) {
        const k = L[i].k;
        if (!sonraki && /^(EKLER|EK\s*[-:]?\s*\d+\b.*|TABLOLAR LISTESI|KISALTMALAR|.*ONCEKI (YIL|DONEM|DENETIM).*(BULGU|RAPOR).*|.*BULGULARIN (IZLENMESI|DURUMU).*)$/.test(k) && k.length < 160) break;
        if (bolumBasi(k)) continue;
        satir.push(L[i].t);
      }
      return { no: x.b.no, tur: x.b.tur, baslik: x.b.baslik, sayfa: L[x.i].p, govde: paragraf(satir).slice(0, 40000) };
    });
    return { bulgular: out, eslesen: bulunan.length };
  }

  // satırları paragraflara birleştir
  function paragraf(satir) {
    const P = []; let cur = '';
    for (const t of satir) {
      if (!cur) { cur = t; continue; }
      const yeniP = /[.:;!?]["”’)]?$/.test(cur) && /^[A-ZÇĞİÖŞÜ0-9“"(•\-–]/.test(t);
      if (yeniP) { P.push(cur); cur = t; }
      else if (/[a-zçğıöşü]-$/.test(cur) && /^[a-zçğıöşü]/.test(t)) cur = cur.slice(0, -1) + t;
      else cur += ' ' + t;
    }
    if (cur) P.push(cur);
    return P.join('\n');
  }

  return { eskiAyikla, harfDuzelt, raporOku, govdeAyikla, paragraf, satirlar };
});
