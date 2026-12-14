// Іконки апки — власні SVG в одному стилі (лінія 2 px, заокруглені кінці).
// У HTML: <i data-i="calendar"></i> — замінюється на SVG при старті (hydrateIcons).
// У JS: svg('calendar') — рядок; iconText(node, 'calendar', 'Текст') — іконка + текст.
const P = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  car: '<path d="M5 17H4a1 1 0 0 1-1-1v-3.5L5 7.5A2 2 0 0 1 6.9 6h10.2A2 2 0 0 1 19 7.5l2 5V16a1 1 0 0 1-1 1h-1"/><path d="M3.5 12.5h17"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/><path d="M9.5 17h5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/><rect x="7" y="13.5" width="3.5" height="3.5" rx=".8" class="f"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M15.5 4.8a3.2 3.2 0 0 1 0 6.3M18 14.8c2 .6 3.2 2.3 3.5 5.2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.7-4 3.7-6 7.5-6s6.8 2 7.5 6"/>',
  userPlus: '<circle cx="10" cy="8" r="3.8"/><path d="M3 20.5c.7-3.9 3.5-6 7-6 1.6 0 3 .4 4.2 1.2"/><path d="M18.5 13.5v7M15 17h7"/>',
  folder: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6a2 2 0 0 1 1.4.6L12 7h6.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M3 10.5h18"/>',
  sliders: '<path d="M4 6.5h9M17 6.5h3M4 12h3M11 12h9M4 17.5h11M19 17.5h1"/><circle cx="15" cy="6.5" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17.5" r="2"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3M12 6.5v6M9.5 10l2.5 2.5 2.5-2.5"/>',
  play: '<path d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.3-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5z" class="f"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5" class="f"/>',
  coffee: '<path d="M4 9h12v4.5A5.5 5.5 0 0 1 10.5 19h-1A5.5 5.5 0 0 1 4 13.5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5c-.6.8-.6 1.7 0 2.5M12 3.5c-.6.8-.6 1.7 0 2.5"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  sheet: '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M3.5 9h17M3.5 14.5h17M9.5 9v11.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  fuel: '<path d="M4.5 20.5V6a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v14.5M3 20.5h12M6.5 8.5h5"/><path d="M13.5 11h1.8a1.7 1.7 0 0 1 1.7 1.7v3.6a1.5 1.5 0 0 0 3 0V9.2L17.5 6.7"/>',
  gauge: '<path d="M3.5 17a8.5 8.5 0 1 1 17 0"/><path d="M12 17l4.2-5M6.5 13.5l1 .6M12 8.5V9.7M17.5 13.5l-1 .6"/><circle cx="12" cy="17" r="1.4" class="f"/>',
  pencil: '<path d="M4 20h4L19.3 8.7a2.1 2.1 0 0 0 0-3L18.3 4.7a2.1 2.1 0 0 0-3 0L4 16z"/><path d="M13.5 6.5l4 4"/>',
  alarm: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.8M4.5 4.5 2.8 6.2M19.5 4.5l1.7 1.7"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.8 2.8L16.2 9.7"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M4 7l8 6 8-6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  share: '<path d="M8 9.5H6.5A1.5 1.5 0 0 0 5 11v8.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V11a1.5 1.5 0 0 0-1.5-1.5H16M12 14V3M8.5 6.5 12 3l3.5 3.5"/>',
  addSquare: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4.5V8.5h-4"/>',
  warn: '<path d="M10.3 4.2 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4.5M12 17.2v.1"/>',
  idcard: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="11" r="2.3"/><path d="M5.8 16.2c.5-1.6 1.7-2.4 3.2-2.4s2.7.8 3.2 2.4M14.5 10h3.5M14.5 13.5h3.5"/>',
  userCheck: '<circle cx="10" cy="8" r="3.8"/><path d="M3 20.5c.7-3.9 3.5-6 7-6 1.6 0 3 .4 4.2 1.2"/><path d="M15 17.5l2.2 2.2 4.3-4.4"/>',
  megaphone: '<path d="M4 10.2v3.6a1.2 1.2 0 0 0 1.2 1.2H7.5l8 4.5V4.5l-8 4.5H5.2A1.2 1.2 0 0 0 4 10.2z"/><path d="M7.5 15l1.3 4.5h2.4l-1.1-3.8M18.5 9.2a3.8 3.8 0 0 1 0 5.6"/>',
  camera: '<path d="M4 8.5A2 2 0 0 1 6 6.5h1.8l1.4-2h5.6l1.4 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  umbrella: '<path d="M3 12a9 9 0 0 1 18 0z"/><path d="M12 3v1M12 12v6.5a2.5 2.5 0 0 1-5 0"/>',
  repeat: '<path d="M16.5 3l3 3-3 3"/><path d="M4.5 11.5V10a4 4 0 0 1 4-4h11"/><path d="M7.5 21l-3-3 3-3"/><path d="M19.5 12.5V14a4 4 0 0 1-4 4h-11"/><circle cx="12" cy="12" r="1.6" class="f"/>',
  pulse: '<path d="M2.5 12.5h4l2.5-6.5 5 13 2.7-6.5h4.8"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  party: '<path d="M3.5 20.5 8 8l8 8z"/><path d="M8 8c1.5 2.5 4 5 8 8" opacity=".55"/><path d="M14.5 3.5c.7 1.4.3 2.6-.8 3.6M20.5 9.5c-1.4-.7-2.6-.3-3.6.8M18 3v2M21 6h-2M12 2.5v1"/>',
  ban: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2.2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.6v4.8M18 9.6v4.8"/>',
  road: '<path d="M8 3 4 21M16 3l4 18M12 4v3M12 11v3M12 18v2"/>',
  wrench: '<path d="M14.5 4.2a5 5 0 0 0-4.2 6.6L4 17.1a2.1 2.1 0 0 0 3 3l6.3-6.3a5 5 0 0 0 6.6-4.2l-3 1.6-2.7-.4-.4-2.7z"/>',
  box: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9M8 5.3l8 4.4"/>',
  more: '<circle cx="5" cy="12" r="1.6" class="f"/><circle cx="12" cy="12" r="1.6" class="f"/><circle cx="19" cy="12" r="1.6" class="f"/>',
  pause: '<rect x="6.5" y="5" width="3.5" height="14" rx="1" class="f"/><rect x="14" y="5" width="3.5" height="14" rx="1" class="f"/>',
  trash: '<path d="M3.5 6.5h17M9 6.5V4.8A1.3 1.3 0 0 1 10.3 3.5h3.4A1.3 1.3 0 0 1 15 4.8v1.7M18.5 6.5l-.9 12.6a2 2 0 0 1-2 1.9H8.4a2 2 0 0 1-2-1.9L5.5 6.5M10 11v5.5M14 11v5.5"/>',
  out: '<path d="M4 12h12M11 6.5 16.5 12 11 17.5M20 5v14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  chevL: '<path d="M14.5 6 8.5 12l6 6"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17.5 5-5 4 4 2.5-2.5 4.5 4"/>',
  logout: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16.5 5.5 12 10 7.5M5.5 12H15"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5"/>',
};

// Значки календаря однакового видимого розміру: viewBox щільно навколо малюнка (з однаковим полем).
// Обчислено з getBBox; новий значок у клітинках календаря — додати сюди (tests/calendar.test.mjs перевіряє).
export const FIT = {
  calendar: '1.4 1.4 21.2 21.2', alarm: '1.2 1.7 21.6 21.6', userCheck: '1.4 1.5 21.7 21.7', car: '1.4 1.9 21.2 21.2',
  checkCircle: '1.4 1.4 21.2 21.2', repeat: '1.4 1.4 21.2 21.2', umbrella: '1.4 1.4 21.2 21.2', party: '1.65 0.9 21.2 21.2',
  ban: '1.9 1.9 20.2 20.2', clock: '1.4 1.4 21.2 21.2', cash: '0.9 0.9 22.2 22.2',
};
export const svgFit = (name, cls = '') =>
  `<svg class="i${cls ? ' ' + cls : ''}" viewBox="${FIT[name] || '0 0 24 24'}" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`;

export const svg = (name, cls = '') =>
  `<svg class="i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`;

// Вміст вузла: іконка + текст (текст — безпечно, через textContent)
export function iconText(node, name, text) {
  node.innerHTML = svg(name);
  if (text) node.append(document.createTextNode(' ' + text));
  return node;
}

// Елемент-іконка
export function iconEl(name, cls) {
  const t = document.createElement('template');
  t.innerHTML = svg(name, cls);
  return t.content.firstChild;
}

// Те саме, але лише коли змінилось (кнопки, що оновлюються щосекунди, не перемальовуються)
export function setIconText(node, name, text) {
  const k = name + '|' + text;
  if (node.dataset.ik !== k) { iconText(node, name, text); node.dataset.ik = k; }
}

// <i data-i="назва"></i> у розмітці → SVG
export function hydrateIcons(root = document) {
  for (const n of root.querySelectorAll('i[data-i]')) n.replaceWith(iconEl(n.dataset.i, n.className));
}
