// Preserve as many original artwork positions as possible. This keeps imported section
// headings and other page content in place while allowing the saved sequence to change.
function retainedSlots(items, slots) {
  const slotsByWork = new Map();
  for (const [index, slot] of slots.entries()) {
    const id = slot.anchor.dataset.work;
    if (!slotsByWork.has(id)) slotsByWork.set(id, []);
    slotsByWork.get(id).push(index);
  }
  const candidates = [];
  for (const [index, { work }] of items.entries()) {
    const slot = slotsByWork.get(work.id)?.shift();
    if (slot !== undefined) candidates.push({ index, slot, length: 1, previous: null });
  }

  let longest = null;
  for (const [index, candidate] of candidates.entries()) {
    for (let earlier = 0; earlier < index; earlier++) {
      const previous = candidates[earlier];
      if (previous.slot < candidate.slot && previous.length >= candidate.length) {
        candidate.length = previous.length + 1;
        candidate.previous = previous;
      }
    }
    if (!longest || candidate.length > longest.length) longest = candidate;
  }

  const retained = new Map();
  for (let match = longest; match; match = match.previous) {
    retained.set(match.index, slots[match.slot]);
  }
  return retained;
}

const normalize = (text) => (text || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
const measurement = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?[¼½¾⅛⅜⅝⅞]?|[¼½¾⅛⅜⅝⅞])(?:\s*(?:mm|cm|m|in\b|["″]))?`;
const dimensions = new RegExp(`\\b${measurement}(?:\\s*[x×]\\s*${measurement}){1,2}`, 'iu');

function detailLines(value, names) {
  const lines = (value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  // Legacy captions sometimes wrap the artist or title over several lines.
  for (;;) {
    const length = lines.findIndex((_, index) => names.has(normalize(lines.slice(0, index + 1).join(' '))));
    if (length < 0) break;
    lines.splice(0, length + 1);
  }
  return lines
    .filter((line) => !/^(?:(?:CAD|USD)\s*)?\$/i.test(line))
    .map((line) => line.replace(/\$\s*\d[\d,.]*(?:\s*(?:CAD|USD)\b)?/gi, '').trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line) && !names.has(normalize(line)));
}

function captionDetails(work, placement, existing, caption) {
  const names = new Set([normalize(work.artist), normalize(work.title)]);
  for (const element of caption.querySelectorAll('strong, b, em, i')) {
    if (element.textContent.trim()) names.add(normalize(element.textContent));
  }
  const catalogDetails = detailLines(work.caption, names);
  const placementDetails = work.edited ? [] : detailLines(placement.caption, names);
  const primary = placementDetails.length ? placementDetails : catalogDetails;
  const visible = [];
  let shown = existing;
  for (const line of primary) {
    const size = dimensions.exec(line);
    if (shown.includes(normalize(line)) || (size && dimensions.test(shown))) continue;
    const description = size ? line.slice(0, size.index).trim().replace(/[,;:]+$/, '').trim() : '';
    const next = description && shown.includes(normalize(description)) ? line.slice(size.index) : line;
    visible.push(next);
    shown += ' ' + normalize(next);
  }
  if (!work.edited && !dimensions.test(shown)) {
    const size = catalogDetails.map((line) => dimensions.exec(line)?.[0]).find(Boolean);
    if (size) visible.push(size);
  }
  return visible.join('\n');
}

function emphasizeArtist(caption, artist) {
  const name = artist.trim().split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const pattern = new RegExp(name, 'iu');
  const walker = document.createTreeWalker(caption, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const match = pattern.exec(node.data);
    if (!match) continue;
    if (!node.parentElement.closest('strong, b')) {
      const strong = document.createElement('strong');
      strong.textContent = match[0];
      node.replaceWith(node.data.slice(0, match.index), strong, node.data.slice(match.index + match[0].length));
    }
    return;
  }
}

function captionFor(work, placement, safeContent) {
  const caption = document.createElement('figcaption');
  caption.className = 'artwork-caption';
  if (!work.edited && placement.inline_html) caption.append(safeContent(placement.inline_html));

  const text = caption.cloneNode(true);
  for (const br of text.querySelectorAll('br')) br.replaceWith(' ');
  const existing = normalize(text.textContent);
  const titleName = normalize(work.title);
  if (titleName && !existing.includes(titleName) && !caption.querySelector('em, i')) {
    const title = document.createElement('em');
    title.textContent = work.title;
    if (caption.textContent.trim()) caption.append(document.createElement('br'));
    caption.append(title);
  }
  const artistName = normalize(work.artist);
  if (artistName) {
    const bareName = work.artist.replace(/(?:[ ,]+(?:RCA|CM|OC|O\.Ont\.?))+$/i, '').trim();
    if (existing.includes(artistName)) emphasizeArtist(caption, work.artist);
    else if (bareName && existing.includes(normalize(bareName))) emphasizeArtist(caption, bareName);
    else {
      const artist = document.createElement('strong');
      artist.textContent = work.artist;
      if (caption.textContent.trim()) caption.prepend(document.createElement('br'));
      caption.prepend(artist);
    }
  }
  const details = captionDetails(work, placement, existing, caption);
  if (details) {
    const note = document.createElement('span');
    note.className = 'artwork-caption-detail';
    note.textContent = details;
    caption.append(note);
  }
  return caption;
}

function insertCards(cards, reference, cell, before) {
  if (!cards.length) return;
  const content = document.createDocumentFragment();
  for (const card of cards) {
    const element = cell ? document.createElement('td') : card;
    if (cell) element.append(card);
    content.append(element);
  }
  if (before) reference.before(content);
  else reference.after(content);
}

export function renderArtwork(container, placements, works, assets, { safeContent, setThumbnail, open }) {
  const slots = [...container.querySelectorAll('a[data-work]')].map((anchor) => {
    const parent = anchor.closest('td');
    const cell = parent?.querySelectorAll('a[data-work]').length === 1 ? parent : null;
    return { anchor, cell, caption: cell?.querySelector('[data-art-caption]') };
  });
  const artworkMap = new Map(works.map((work) => [work.id, work]));
  const defaultGroup = placements.find(({ group }) => group && group !== 'gallery')?.group || 'gallery';
  const items = [];
  for (const placement of placements) {
    const work = artworkMap.get(placement.work_id);
    if (!work) continue;
    items.push({
      work,
      placement,
      asset: assets.get(work.asset_id),
      text: work.title || 'View artwork',
      group: placement.group && placement.group !== 'gallery' ? placement.group : defaultGroup
    });
  }

  const retained = retainedSlots(items, slots);
  const pending = [];
  let last;
  for (const [index, item] of items.entries()) {
    const card = document.createElement('figure');
    card.className = 'artwork-card';
    const link = document.createElement('a');
    link.href = '#artwork';
    link.dataset.work = item.work.id;
    link.setAttribute('aria-label', item.text);
    link.addEventListener('click', (event) => {
      event.preventDefault();
      open(link, item, items.filter((candidate) => candidate.group === item.group));
    });
    const image = document.createElement('img');
    image.alt = item.text;
    image.loading = 'lazy';
    link.append(image);
    setThumbnail(image, item.asset?.thumbnail);
    const caption = captionFor(item.work, item.placement, safeContent);
    card.append(link, caption);
    const slot = retained.get(index);
    if (!slot) {
      pending.push(card);
      continue;
    }
    insertCards(pending.splice(0), slot.cell || slot.anchor, slot.cell, true);
    slot.anchor.replaceWith(card);
    last = { position: slot.cell || card, cell: slot.cell };
  }
  if (last) insertCards(pending, last.position, last.cell, false);
  else if (slots.length) insertCards(pending, slots[0].cell || slots[0].anchor, slots[0].cell, true);
  else if (pending.length) {
    const grid = document.createElement('div');
    grid.className = 'artwork-grid';
    grid.append(...pending);
    container.append(grid);
  }

  for (const { anchor, caption, cell } of slots) {
    anchor.remove();
    caption?.remove();
    if (cell && !cell.children.length && !cell.textContent.trim()) cell.remove();
  }
}
