// Checks the order when it is placed. Both twins load this file; the broken twin's form carries
// data-clear-on-error, and loses everything typed and chosen when the postcode is rejected. A missing photo, size,
// paper or address is refused in both twins, without clearing anything: an empty order never goes through.
const form = document.querySelector('form');
const NAMES = { photo: 'a photo', size: 'a size', paper: 'a paper', address: 'the address' };
form.addEventListener('submit', (e) => {
  const postcode = form.elements.postcode;
  const missingError = document.getElementById('missing-error');
  if (!/^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/i.test(postcode.value.trim())) {
    e.preventDefault();
    if ('clearOnError' in form.dataset) form.reset();
    postcode.setAttribute('aria-invalid', 'true');
    document.getElementById('postcode-error').hidden = false;
    return;
  }
  postcode.removeAttribute('aria-invalid');
  document.getElementById('postcode-error').hidden = true;
  const missing = Object.keys(NAMES).filter((n) => !form.elements[n].value.trim());
  if (!missing.length) return;
  e.preventDefault();
  for (const n of Object.keys(NAMES)) form.elements[n].toggleAttribute('aria-invalid', missing.includes(n));
  const list = missing.map((n) => NAMES[n]);
  missingError.querySelector('strong').textContent = `Still needed: ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]}.`;
  missingError.hidden = false;
});
