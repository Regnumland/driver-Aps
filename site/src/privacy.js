// «Як фірма обробляє твої дані» (RODO) — повний текст (index.html, #privDlg, перекладено 4 мовами).
// Дані фірми — з Налаштування → «Дані фірми» (settings/company.firm); новому працівнику — з inviteInfo.
import { T } from './i18n.js';

const $ = (id) => document.getElementById(id);

export function firmText(firm) {
  const f = firm || {};
  const who = [f.name, f.address].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  if (!who) return T('фірма, яка тебе запросила (її назву й адресу скаже керівник)');
  return f.contact ? T('{0}; контакт: {1}', who, f.contact) : who;
}

export function showPrivacy(firm) {
  for (const n of document.querySelectorAll('#privDlg .pv-firm')) n.textContent = firmText(firm);
  if (!$('privDlg').open) $('privDlg').showModal();
}
$('privClose').addEventListener('click', () => $('privDlg').close());
