import { escapeHtml } from './publicPage.ts';
import { SITE_ID_NOUNS } from './siteIdSuggestions.ts';

export const SITE_ID_FIELD_STYLES = `
form.buy .field { display: grid; gap: .3rem; }
form.buy .site-id { display: flex; gap: .5rem; }
form.buy .site-id input { flex: 1; min-width: 0; }
form.buy .site-id button { background: var(--surface); color: var(--ink); border-color: var(--axis); font-weight: 400; white-space: nowrap; }
`;

// The shuffle runs in the page so a new name costs no round trip; the server still checks it's free on submit
const shuffleScript = `<script>
(() => {
  const nouns = ${JSON.stringify([...new Set(SITE_ID_NOUNS)])};
  const input = document.getElementById('site-id');
  document.getElementById('site-id-shuffle').addEventListener('click', () => {
    const chosen = new Set();
    while (chosen.size < 3) chosen.add(nouns[Math.floor(Math.random() * nouns.length)]);
    input.value = [...chosen].join('-');
    input.focus();
  });
})();
</script>`;

export function siteIdField(value: string): string {
  return `<div class="field"><label for="site-id">Site ID <small>Used in your tracking tag. Letters, numbers, ".", "_" or "-". Keep our suggestion or type your own.</small></label>
<div class="site-id"><input id="site-id" type="text" name="siteId" required maxlength="64" autocapitalize="none" spellcheck="false" value="${escapeHtml(value)}"><button type="button" id="site-id-shuffle">Suggest another</button></div></div>
${shuffleScript}`;
}
