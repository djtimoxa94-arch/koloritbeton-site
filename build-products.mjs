#!/usr/bin/env node
/**
 * build-products.mjs — генерирует товарные страницы из той же Google-таблицы,
 * что кормит каталог на главной.
 *
 *   node build-products.mjs                 # берёт sheetUrl из data.json
 *   node build-products.mjs ./sheet.csv     # или локальный CSV
 *   node build-products.mjs --out pages     # куда сложить (по умолчанию products)
 *
 * Результат: products/<категория>/<slug>/index.html + sitemap-products.xml
 * Страницы статические: поисковик видит весь текст сразу, без JS.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { buildContentPages, HELP_BY_CAT, POST_TITLES } from "./content-pages.mjs";

const ARGS = process.argv.slice(2);
const OUT = (() => { const i = ARGS.indexOf("--out"); return i >= 0 ? ARGS[i + 1] : "products"; })();
const SRC = ARGS.find(a => !a.startsWith("--") && a !== OUT);

/* ---------- категории: ключ = колонка «Раздел» в таблице ---------- */
const CAT = {
  "брусчатка":          { slug: "bruschatka", label: "Брусчатка",           unit: "м²",  unitGen: "брусчатки" },
  "тротуарная плитка":  { slug: "plitka",     label: "Тротуарная плитка",   unit: "м²",  unitGen: "тротуарной плитки" },
  "бордюры и водосток": { slug: "bordyury",   label: "Бордюры и водосток",  unit: "шт.", unitGen: "бордюров" },
  "бордюры":            { slug: "bordyury",   label: "Бордюры и водосток",  unit: "шт.", unitGen: "бордюров" },
  "проступи":           { slug: "prostupi",   label: "Проступи",            unit: "шт.", unitGen: "проступей" },
  "фасадные панели":    { slug: "paneli",     label: "Фасадные панели",     unit: "м²",  unitGen: "фасадных панелей" },
  "плиты мощения":      { slug: "plity",      label: "Плиты мощения",       unit: "м²",  unitGen: "плит мощения" }
};
const catOf = (label) => CAT[label] || CAT[Object.keys(CAT).find(k => label.startsWith(k))];

const DELIVERY = [
  ["Самовывоз", "ул. Гожская, 2А", "бесплатно"],
  ["Гродно", "доставка манипулятором", "по объёму"],
  ["Гродненская область", "по расстоянию", "по объёму"]
];

/* ---------- CSV ---------- */
function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  text = text.replace(/^\uFEFF/, "");
  const first = text.split("\n")[0];
  const delim = (first.includes(";") && !first.includes(",")) ? ";" : ",";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function getCSV() {
  if (SRC && existsSync(SRC)) return readFileSync(SRC, "utf8");
  const data = JSON.parse(readFileSync("data.json", "utf8"));
  const url = data?.settings?.sheetUrl;
  if (!url) throw new Error("Нет sheetUrl в data.json и не указан локальный CSV");
  const r = await fetch(url);
  if (!r.ok) throw new Error("Таблица недоступна: HTTP " + r.status);
  return r.text();
}

const rows = parseCSV(await getCSV());
const head = rows.shift().map(h => h.trim().toLowerCase());
const col = (name) => head.indexOf(name);
const iCat = col("раздел"), iName = col("название"), iSpecs = col("размеры"),
      iDesc = col("описание"), iBadge = col("бейдж"), iPhoto = col("фото"), iShow = col("показывать");

const items = [];
for (const r of rows) {
  const name = (r[iName] || "").trim();
  if (!name) continue;
  if (iShow >= 0 && (r[iShow] || "").toLowerCase().trim() === "нет") continue;
  const cat = catOf((r[iCat] || "").trim().toLowerCase());
  if (!cat) continue;
  const prices = [];
  for (let k = 1; k <= 4; k++) {
    const v = (r[col(`вариант ${k}`)] || "").trim();
    const p = parseFloat(String(r[col(`цена ${k}`)] || "").replace(",", "."));
    if (v && p > 0) prices.push({ variant: v, price: p });
  }
  if (!prices.length) continue;
  const photo = (r[iPhoto] || "").trim();
  items.push({
    cat, name, specs: (r[iSpecs] || "").trim(), desc: (r[iDesc] || "").trim(),
    badge: (r[iBadge] || "").trim(), prices,
    slug: photo.replace(/\.[a-z]+$/i, "") || name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    img: photo || "logo.png"
  });
}

/* ---------- helpers ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => n.toLocaleString("ru-RU").replace(/\u00A0/g, " ");
let SITE = (process.env.SITE_URL || "").replace(/\/+$/, "");
if (!SITE) {
  try { SITE = String(JSON.parse(readFileSync("data.json", "utf8"))?.settings?.siteUrl || "").replace(/\/+$/, ""); } catch {}
}
SITE = SITE || "https://koloritbeton.qzz.io";
const byn = '<svg class="byn" viewBox="0 0 336 412" aria-hidden="true"><use href="#i-byn"/></svg>';

function page(it, siblings) {
  const url = `${SITE}/${it.cat.slug}/${it.slug}/`;
  const min = Math.min(...it.prices.map(p => p.price));
  const max = Math.max(...it.prices.map(p => p.price));
  const title = `${it.cat.label}: «${it.name}» — купить в Гродно | Koloritbeton`;
  const desc = `«${it.name}»${it.specs ? ", " + it.specs : ""}. Цена от ${money(min)} BYN за ${it.cat.unit}. Собственное производство в Гродно, доставка по области, расчёт количества и скидки за объём.`;
  const offers = it.prices.map(p => ({
    "@type": "Offer",
    name: p.variant,
    price: p.price.toFixed(2),
    priceCurrency: "BYN",
    availability: "https://schema.org/InStock",
    itemCondition: "https://schema.org/NewCondition",
    url
  }));
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Product",
        "@id": url + "#product",
        name: it.name,
        description: it.desc || `${it.cat.label} «${it.name}» собственного производства, ${it.specs}.`,
        image: [`${SITE}/img/${it.img}`],
        url,
        brand: { "@type": "Brand", name: "Koloritbeton" },
        manufacturer: { "@id": SITE + "/#org" },
        material: "бетон",
        additionalProperty: [
          it.specs && { "@type": "PropertyValue", name: "Размеры", value: it.specs },
          { "@type": "PropertyValue", name: "Единица продажи", value: it.cat.unit }
        ].filter(Boolean),
        offers: {
          "@type": "AggregateOffer",
          priceCurrency: "BYN",
          lowPrice: min.toFixed(2),
          highPrice: max.toFixed(2),
          offerCount: offers.length,
          availability: "https://schema.org/InStock",
          offers
        }
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Главная", item: SITE + "/" },
          { "@type": "ListItem", position: 2, name: it.cat.label, item: `${SITE}/${it.cat.slug}/` },
          { "@type": "ListItem", position: 3, name: it.name, item: url }
        ]
      }
    ]
  };

  const related = siblings.filter(x => x.slug !== it.slug).slice(0, 3);

  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#141413">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline' https://mc.yandex.ru https://www.googletagmanager.com https://www.google-analytics.com https://yastatic.net; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https://mc.yandex.ru https://www.google-analytics.com https://*.google-analytics.com https://*.yandex.ru https://*.yandex.by; connect-src 'self' https://koloritbeton-form.djtimoxa94.workers.dev https://docs.google.com https://*.googleusercontent.com https://mc.yandex.ru https://www.google-analytics.com https://*.google-analytics.com https://region1.google-analytics.com; frame-src https://yandex.by https://yandex.ru https://yandex.com https://*.yandex.by https://*.yandex.ru https://*.yandex.com; base-uri 'self'; form-action 'self' https://koloritbeton-form.djtimoxa94.workers.dev; object-src 'none'">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc.slice(0, 300))}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="product">
<meta property="og:site_name" content="Koloritbeton">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc.slice(0, 200))}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/img/${esc(it.img)}">
<meta property="product:price:amount" content="${min.toFixed(2)}">
<meta property="product:price:currency" content="BYN">
<link rel="icon" href="../../img/logo-128.png" type="image/png">
<link rel="preload" href="../../assets/fonts/golos-cyrillic.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="../../assets/fonts/unbounded-cyrillic.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="../../assets/font.css">
<link rel="stylesheet" href="../../assets/product.css">
<script src="../../assets/motion.js" defer></script>
<script type="application/ld+json">${JSON.stringify(ld, null, 1)}</script>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><symbol id="i-byn" viewBox="0 0 336 412"><g fill="none" stroke="currentColor" stroke-width="46"><path d="M82 0V412M60 23H290M0 292H210M82 193H215A98 98 0 0 1 215 389H82"/></g></symbol></svg>

<header class="hdr">
  <div class="wrap hdr-in">
    <a class="brand" href="../../">
      <img src="../../img/logo-128.png" alt="Koloritbeton" width="40" height="40" onerror="this.style.display='none'">
      <span><b>KOLORITBETON</b><small>ПРОИЗВОДСТВО БЕТОННЫХ ИЗДЕЛИЙ</small></span>
    </a>
    <nav class="hdr-nav">
      <a href="../../#catalog">Каталог</a>
      <a href="../../${it.cat.slug}/">${esc(it.cat.label)}</a>
      <a href="../../blog/">Статьи</a>
      <a href="../../#contacts">Контакты</a>
    </nav>
    <a class="hdr-tel" href="tel:+375297575265">+375 (29) 757-52-65</a>
  </div>
</header>

<main>
  <div class="wrap crumbs" aria-label="Хлебные крошки">
    <a href="../../">Главная</a><span>/</span><a href="../../${it.cat.slug}/">${esc(it.cat.label)}</a><span>/</span><b>${esc(it.name)}</b>
  </div>

  <section class="wrap hero-grid">
    <div class="shot">
      <img src="../../img/${esc(it.img)}" alt="${esc(it.name)} — ${esc(it.cat.label.toLowerCase())}, ${esc(it.specs)}" width="800" height="600">
      ${it.badge ? `<span class="badge">${esc(it.badge)}</span>` : ""}
    </div>
    <div class="buy">
      <h1>${esc(it.cat.label)} «${esc(it.name)}» в Гродно</h1>
      <p class="specs">${esc(it.specs)}</p>
      <p class="lead">${esc(it.desc || "Бетонное изделие собственного производства.")}</p>
      <div class="price-line"><span>Цена</span><strong id="priceNow">${money(min)}</strong>${byn}<em>за ${esc(it.cat.unit)}</em></div>
      <p class="variant-label">Исполнение</p>
      <div class="variants">
        ${it.prices.map((p, idx) => `<label class="chip"><input type="radio" name="variant" value="${idx}" ${idx === 0 ? "checked" : ""} data-name="${esc(p.variant)}"><span>${esc(p.variant)}</span><b>${money(p.price)}</b></label>`).join("")}
      </div>
      <div class="cta">
        <a class="btn primary" href="#order">Оставить заявку</a>
        <a class="btn ghost" href="tel:+375297575265">Позвонить</a>
        <a class="btn ghost" href="../../#item=${encodeURIComponent(it.name)}">В корзину</a>
      </div>
      <p class="note">Цена за ${esc(it.cat.unit)}, без доставки. Цвет на фото условный — точный оттенок покажем на образцах на производстве. Доставка по Гродно и области.</p>
    </div>
  </section>

  <section class="wrap bands">
    <div class="band"><b>Собственное производство</b><span>Гродно, ул. Гожская, 2А</span></div>
    <div class="band"><b>Доставка по области</b><span>манипулятором, по объёму</span></div>
    <div class="band"><b>Скидки за объём</b><span>от 50 ${esc(it.cat.unit)}</span></div>
  </section>

  <section class="wrap calc" id="calculator">
    <h2>Сколько нужно</h2>
    <div class="calc-grid">
      ${it.cat.unit === "м²" ? `<div class="fields">
        <label>Ширина, м <input type="number" id="w" value="5" min="0.5" step="0.5"></label>
        <label>Длина, м <input type="number" id="l" value="10" min="0.5" step="0.5"></label>
        <label>Запас на подрезку
          <select id="m">
            <option value="1.05">5% — простая форма</option>
            <option value="1.10" selected>10% — стандарт</option>
            <option value="1.15">15% — сложная геометрия</option>
          </select>
        </label>
      </div>` : `<div class="fields">
        <label>Количество, шт. <input type="number" id="directQty" value="1" min="1" step="1"></label>
      </div>`}
      <div class="result">
        ${it.cat.unit === "м²" ? `<div><span>Площадь</span><b id="area">50 м²</b></div>
        <div><span>С запасом</span><b id="qty">55 м²</b></div>` : `<div><span>Количество</span><b id="qtyPcs">1 шт.</b></div>`}
        <div class="total"><span>Ориентировочно</span><b id="sum">${money(min)} ${byn}</b></div>
        <a class="btn primary" href="#order">Уточнить и заказать</a>
      </div>
    </div>
  </section>

  <section class="wrap order" id="order">
    <div class="order-copy">
      <h2>Оформление заказа</h2>
      <p class="order-lead">Оставьте контакты — менеджер подтвердит наличие, точную цену и стоимость доставки.</p>
      <ol class="steps">
        <li><b>Выберите исполнение и количество</b><span>${esc(it.name)} — ${esc(it.specs)}</span></li>
        <li><b>Оставьте заявку или позвоните</b><span>+375 (29) 757-52-65</span></li>
        <li><b>Получите подтверждение</b><span>наличие, сроки изготовления и доставка по Гродно и области</span></li>
      </ol>
      <p class="order-help">Или напишите: <a href="https://wa.me/375297575265" target="_blank" rel="noopener noreferrer">WhatsApp</a> · <a href="viber://chat?number=%2B375297575265" rel="noopener noreferrer">Viber</a></p>
    </div>
    <form class="order-form" id="orderForm" novalidate>
      <h3>Оставить заявку</h3>
      <label for="orderVariant">Исполнение</label>
      <select id="orderVariant">
        ${it.prices.map((p, i) => `<option value="${i}">${esc(p.variant)} — ${money(p.price)} BYN</option>`).join("")}
      </select>
      <label for="orderQty">Количество, ${esc(it.cat.unit)}</label>
      <input type="number" id="orderQty" min="${it.cat.unit === "м²" ? "0.5" : "1"}" max="100000" step="${it.cat.unit === "м²" ? "0.5" : "1"}" value="1" inputmode="decimal">
      <label for="orderName">Ваше имя</label>
      <input type="text" id="orderName" autocomplete="name" required maxlength="80">
      <label for="orderPhone">Телефон</label>
      <input type="tel" id="orderPhone" inputmode="tel" autocomplete="tel" placeholder="+375 (__) ___-__-__" required maxlength="25">
      <label for="orderAddress">Адрес доставки (необязательно)</label>
      <input type="text" id="orderAddress" autocomplete="street-address" maxlength="200" placeholder="Город, улица, дом">
      <label for="orderComment">Комментарий</label>
      <textarea id="orderComment" rows="2" placeholder="Сроки, пожелания" maxlength="500"></textarea>
      <p class="order-summary" id="orderSummary"></p>
      <label class="consent"><input type="checkbox" id="orderConsent" required><span>Согласен с <a href="../../privacy/" target="_blank" rel="noopener">политикой</a>, <a href="../../consent/" target="_blank" rel="noopener">согласием на обработку данных</a> и <a href="../../offer/" target="_blank" rel="noopener">условиями оферты</a></span></label>
      <input type="text" id="orderHp" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0;">
      <button type="submit" class="btn primary">Отправить заявку</button>
      <p class="form-status" id="orderStatus" role="status" aria-live="polite"></p>
    </form>
  </section>

  <section class="wrap text">
    <h2>Описание</h2>
    <p>${esc(it.desc)}</p>
    <h2>Характеристики</h2>
    <table class="spec-table">
      <tr><th>Размеры</th><td>${esc(it.specs)}</td></tr>
      <tr><th>Материал</th><td>Бетон, вибропрессование</td></tr>
      <tr><th>Единица продажи</th><td>${esc(it.cat.unit)}</td></tr>
      <tr><th>Исполнения</th><td>${it.prices.map(p => esc(p.variant)).join(", ")}</td></tr>
    </table>
    <h2>Доставка и самовывоз</h2>
    <table class="spec-table">
      ${DELIVERY.map(([z, how, price]) => `<tr><th>${z}</th><td>${how} — ${price}</td></tr>`).join("")}
    </table>
    <p class="note">Разгрузка — 30 BYN. Точную стоимость доставки менеджер считает по объёму и адресу.</p>
  </section>

  ${(() => {
    const links = (HELP_BY_CAT[it.cat.slug] || []).filter(s => POST_TITLES[s]);
    if (!links.length) return "";
    return `<section class="wrap"><div class="help-links"><b>Полезно знать</b>${links.map(s => `<a href="../../blog/${s}/">${esc(POST_TITLES[s])}</a>`).join("")}</div></section>`;
  })()}

  <section class="wrap related">
    <h2>Ещё ${esc(it.cat.label.toLowerCase())}</h2>
    <div class="cards">
      ${related.map(r => `<a class="card" href="../${r.slug}/">
        <img src="../../img/${esc(r.img)}" alt="${esc(r.name)}" width="800" height="600" loading="lazy">
        <div><b>${esc(r.name)}</b><span>${esc(r.specs)}</span><em>от ${money(Math.min(...r.prices.map(p => p.price)))} BYN</em></div>
      </a>`).join("")}
    </div>
  </section>
</main>

<footer class="ftr">
  <div class="wrap ftr-in">
    <p>© 2022–${new Date().getFullYear()} Koloritbeton · УНП 591299505 · г. Гродно, Гожская ул., 2А</p>
    <p><a href="tel:+375297575265">+375 (29) 757-52-65</a> · <a href="../../blog/">Статьи</a> · <a href="../../#contacts">Контакты</a></p>
    <p><a href="../../privacy/">Политика конфиденциальности</a> · <a href="../../consent/">Согласие на обработку данных</a> · <a href="../../offer/">Публичная оферта</a></p>
  </div>
</footer>

<script>
(function(){
  var prices = ${JSON.stringify(it.prices)};
  var unit = ${JSON.stringify(it.cat.unit)};
  var productName = ${JSON.stringify(it.name)};
  var productSpecs = ${JSON.stringify(it.specs)};
  var WORKER_URL = "https://koloritbeton-form.djtimoxa94.workers.dev";
  var formLoadedAt = Date.now();
  var bynHtml = document.querySelector('#sum svg').outerHTML;
  var UTM = (function(){ try { var p = new URLSearchParams(location.search), u = {}; ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'].forEach(function(k){ var v = p.get(k); if (v) u[k.replace('utm_','')] = String(v).slice(0,80); }); return u; } catch(e){ return {}; } })();
  function pad2(n){ return String(n).padStart(2,'0'); }
  function minskParts(){ var o = {}; new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Minsk',year:'2-digit',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).forEach(function(x){ o[x.type]=x.value; }); return o; }
  function minskNow(){ var o = {}; new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).forEach(function(x){ o[x.type]=x.value; }); return o.day + '.' + o.month + '.' + o.year + ', ' + o.hour + ':' + o.minute + ' · Минск'; }
  function makeLeadRef(){ var p = minskParts(), rnd = '00'; try { var a = new Uint8Array(2); crypto.getRandomValues(a); rnd = Array.prototype.map.call(a, function(x){ return x.toString(36).padStart(2,'0'); }).join('').slice(0,2).toUpperCase(); } catch(e){ rnd = String(Math.floor(Math.random()*99)).padStart(2,'0'); } return 'KB-' + p.year + p.month + p.day + '-' + p.hour + p.minute + '-' + rnd; }
  function makeSubmissionId(){ try { if (crypto.randomUUID) return crypto.randomUUID(); } catch(e){} return 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,10); }
  function leadSource(){ var tz = 'Europe/Minsk'; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || tz; } catch(e){} return { page: (location.pathname || '/') + (location.search || ''), referrer: document.referrer ? document.referrer.slice(0,200) : '', utm: UTM, timezone: tz, language: document.documentElement.lang || 'ru' }; }
  function moneyNum(n){ n = Number(n) || 0; return n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }); }
  function buildProductText(d){
    var out = ['📦 ЗАЯВКА С ТОВАРНОЙ СТРАНИЦЫ · ' + d.leadRef, 'Товарная страница', ''];
    if (d.name) out.push(d.name);
    if (d.phone) out.push(d.phone);
    if (d.address) out.push('Адрес: ' + d.address);
    var it = d.items[0];
    out.push('', it.name + (it.variant ? ' · ' + it.variant : '') + ' — ' + it.qty + ' ' + it.unit + ' × ' + moneyNum(it.price) + ' BYN = ' + moneyNum(it.sum) + ' BYN', '', 'Ориентировочно: ' + moneyNum(d.total) + ' BYN');
    if (d.comment) out.push('', 'Комментарий: «' + d.comment + '»');
    out.push('', 'Источник: ' + (d.source && d.source.page ? d.source.page : '/'));
    if (d.source && d.source.utm && Object.keys(d.source.utm).length) out.push('UTM: ' + Object.keys(d.source.utm).map(function(k){ return k + '=' + d.source.utm[k]; }).join(', '));
    out.push(d.time || minskNow());
    return out.filter(function(x,i,a){ return !(x === '' && a[i-1] === ''); }).join('\\n');
  }
  function fmt(n){ return n.toLocaleString('ru-RU').replace(/\\u00A0/g,' '); }
  function num(n){ return n.toLocaleString('ru-RU',{maximumFractionDigits:1}); }
  var current = 0;
  var priceNow = document.getElementById('priceNow');
  var sumEl = document.getElementById('sum');
  var radios = Array.prototype.slice.call(document.querySelectorAll('input[name=variant]'));
  var orderVariant = document.getElementById('orderVariant');
  var orderQty = document.getElementById('orderQty');
  var orderSummary = document.getElementById('orderSummary');
  var w = document.getElementById('w'), l = document.getElementById('l'), m = document.getElementById('m'), directQty = document.getElementById('directQty');
  var areaEl = document.getElementById('area'), qtyEl = document.getElementById('qty'), qtyPcs = document.getElementById('qtyPcs');
  function setChips(){ radios.forEach(function(r, i){ var chip = r.closest('.chip'); if (chip) chip.classList.toggle('on', i === current); }); }
  function setVariant(i){
    if (i < 0 || i >= prices.length) i = 0;
    current = i;
    radios.forEach(function(r){ r.checked = (+r.value) === current; });
    if (orderVariant) orderVariant.value = String(current);
    if (priceNow) priceNow.innerHTML = fmt(prices[current].price) + ' ' + bynHtml;
    setChips(); calc(); updateOrder();
  }
  function chosenPrice(){ return prices[current].price; }
  function calc(){
    var q = 0;
    if (unit === 'м²' && w && l) {
      var a = (parseFloat(w.value)||0) * (parseFloat(l.value)||0);
      q = a * (parseFloat(m && m.value)||1.1);
      if (areaEl) areaEl.textContent = num(a) + ' м²';
      if (qtyEl) qtyEl.textContent = num(q) + ' м²';
    } else if (directQty) {
      q = parseFloat(directQty.value)||0;
      if (qtyPcs) qtyPcs.textContent = num(q) + ' шт.';
    }
    if (sumEl) sumEl.innerHTML = fmt(Math.round(q * chosenPrice())) + ' ' + bynHtml;
  }
  function updateOrder(){
    if (!orderQty || !orderSummary) return;
    var q = parseFloat(orderQty.value)||0;
    orderSummary.textContent = num(q) + ' ' + unit + ' × ' + fmt(chosenPrice()) + ' BYN = ' + fmt(Math.round(q * chosenPrice() * 100) / 100) + ' BYN';
  }
  radios.forEach(function(r){ r.addEventListener('change', function(){ setVariant(+r.value); }); });
  if (orderVariant) orderVariant.addEventListener('change', function(){ setVariant(+orderVariant.value); });
  [w,l,m,directQty].forEach(function(el){ if (!el) return; el.addEventListener('input', calc); el.addEventListener('change', calc); });
  if (orderQty) orderQty.addEventListener('input', updateOrder);
  setChips();
  calc(); updateOrder();
  var form = document.getElementById('orderForm');
  if (form) form.addEventListener('submit', async function(e){
    e.preventDefault();
    var status = document.getElementById('orderStatus');
    var btn = form.querySelector('button[type=submit]');
    var nameEl = document.getElementById('orderName');
    var phoneEl = document.getElementById('orderPhone');
    var consent = document.getElementById('orderConsent');
    var hp = document.getElementById('orderHp');
    var name = nameEl.value.trim().slice(0, 80);
    var phone = phoneEl.value.trim().slice(0, 25);
    var digits = phone.replace(/\\D/g,'');
    var qty = parseFloat(orderQty.value)||0;
    status.className = 'form-status error';
    if (hp && hp.value) return;
    if (Date.now() - formLoadedAt < 2000) return;
    var lastOrder = 0; try { lastOrder = +(localStorage.getItem('kb_order_ts') || 0); } catch (e) {}
    if (lastOrder && Date.now() - lastOrder < 30000) { status.textContent = 'Заявка уже отправлена. Если нужно повторить — позвоните: +375 (29) 757-52-65'; return; }
    if (!name) { status.textContent = 'Укажите имя.'; nameEl.focus(); return; }
    if (digits.length !== 12 || digits.indexOf('375') !== 0) { status.textContent = 'Укажите телефон в формате +375 (XX) XXX-XX-XX.'; phoneEl.focus(); return; }
    if (!(qty > 0)) { status.textContent = 'Укажите количество.'; orderQty.focus(); return; }
    if (consent && !consent.checked) { status.textContent = 'Подтвердите согласие с политикой, согласием на обработку данных и условиями оферты.'; consent.focus(); return; }
    var price = chosenPrice();
    var sum = Math.round(qty * price * 100) / 100;
    var addressEl = document.getElementById('orderAddress');
    var address = addressEl ? addressEl.value.trim().slice(0, 200) : '';
    var comment = document.getElementById('orderComment').value.trim().slice(0, 500);
    var leadRef = makeLeadRef(), submissionId = makeSubmissionId();
    var data = {
      v: 1, type: 'product', leadRef: leadRef, submissionId: submissionId,
      name: name, phone: phone, address: address, comment: comment,
      items: [{ name: productName, variant: prices[current].variant, qty: qty, unit: unit, price: price, sum: sum, discount: 0 }],
      total: sum, source: leadSource(), consent: true, formStartedAt: formLoadedAt
    };
    data.time = minskNow();
    var text = buildProductText(data);
    btn.disabled = true; var old = btn.textContent; btn.textContent = 'Отправляем…';
    try {
      var res = await fetch(WORKER_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: text, hp: hp ? hp.value : '', data: data, leadRef: leadRef, submissionId: submissionId }) });
      if (!res.ok) throw new Error('send failed');
      var out = null; try { out = await res.json(); } catch (e) {}
      var finalRef = (out && out.leadRef) || leadRef;
      try { localStorage.setItem('kb_order_ts', String(Date.now())); } catch (err) {}
      status.className = 'form-status ok';
      status.textContent = 'Заявка № ' + finalRef + ' отправлена! Менеджер свяжется с вами в рабочее время.';
      form.reset();
      setVariant(current);
    } catch (err) {
      status.className = 'form-status error';
      status.textContent = 'Не удалось отправить. Позвоните: +375 (29) 757-52-65';
    } finally { btn.disabled = false; btn.textContent = old; }
  });
})();
</script>
</body>
</html>`;
}

/* ---------- запись ---------- */
let n = 0;
const urls = [];
for (const it of items) {
  const dir = join(OUT, it.cat.slug, it.slug);
  mkdirSync(dir, { recursive: true });
  const siblings = items.filter(x => x.cat.slug === it.cat.slug);
  writeFileSync(join(dir, "index.html"), page(it, siblings), "utf8");
  urls.push(`${SITE}/${it.cat.slug}/${it.slug}/`);
  n++;
}

const hub = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Товарные страницы — предпросмотр</title>
<link rel="stylesheet" href="../assets/product.css"></head><body>
<header class="hdr"><div class="wrap hdr-in"><a class="brand" href="../index.html"><img src="../img/logo-128.png" alt="" width="40" height="40"><span><b>KOLORITBETON</b><small>ПРЕДПРОСМОТР</small></span></a></div></header>
<main class="wrap text" style="margin-top:36px">
<h1>Товарные страницы: ${n} шт.</h1>
<p>Служебная страница предпросмотра, в поиске не индексируется. Боевой адрес — <code>/&lt;категория&gt;/&lt;slug&gt;/</code>.</p>
${[...new Set(items.map(i => i.cat))].map(c => `<h2>${esc(c.label)} <small style="color:#6b6760;font-weight:400">/${c.slug}/</small></h2><ul>${items.filter(i => i.cat === c).map(i => `<li><a href="./${c.slug}/${i.slug}/">${esc(i.name)}</a> — ${esc(i.specs)} — от ${money(Math.min(...i.prices.map(p => p.price)))} BYN</li>`).join("")}</ul>`).join("")}
</main></body></html>`;
mkdirSync(OUT, { recursive: true });
if (process.env.WRITE_PREVIEW === "1") writeFileSync(join(OUT, "preview.html"), hub, "utf8");

writeFileSync(join(OUT, "sitemap-products.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  urls.map(u => `  <url>\n    <loc>${u}</loc>\n    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>`).join("\n") +
  `\n</urlset>\n`, "utf8");

/* ---------- категории и статьи ---------- */
const content = buildContentPages({ items, money, SITE, esc });
for (const pg of content.pages) {
  const full = join(OUT, pg.path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, pg.html, "utf8");
}
writeFileSync(join(OUT, "sitemap-pages.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  content.urls.map(u => `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`).join("\n") +
  `\n</urlset>\n`, "utf8");

console.log(`готово: ${n} товарных, ${content.pages.length} категорий/статей в ${OUT}/; sitemap-products.xml (${urls.length}), sitemap-pages.xml (${content.urls.length})`);
