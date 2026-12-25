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
    const metin = await D.pdfMetin(u8, inflate, { maxSayfa: 3000 });
    const sayfalar = metin.split('\f');
    if (sayfalar.length && !sayfalar[sayfalar.length - 1].trim()) sayfalar.pop();
    const sayfa = sayfalar.length;
    const liste = D.bulgulariAyikla(metin);
    const harfSay = metin.replace(/\s+/g, '').length;
    if (!liste.bulgular.length) {
      const S = sade(metin), yok = /HERHANGI BIR (DENETIM )?BULGU(SU)? TESPIT EDILMEMISTIR|BULGU(YA)? (YER VERILMEMISTIR|RASTLANMAMISTIR)/.test(S) || !/DENETIM BULGULARI|BULGU LISTESI/.test(S);
      return { sayfa, bulgular: [], durum: yok ? 'bulgusuz' : harfSay < sayfa * 200 ? 'taranmis' : 'listeyok' };
    }
    const govde = govdeAyikla(sayfalar, liste.bulgular);
    return { sayfa, bulgular: govde.bulgular, eslesen: govde.eslesen, durum: 'ok' };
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

  return { raporOku, govdeAyikla, paragraf, satirlar };
});
