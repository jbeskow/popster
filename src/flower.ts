import { html, svg } from 'lit-html';

/** A daisy. Colours come from CSS: `color` for the petals, --eye for the centre. */
export function flower(petals = 8, left = petals, eye = 14) {
  const width = 118 / petals;
  return html`<svg class="flower" viewBox="-50 -50 100 100" aria-hidden="true">
    ${Array.from({ length: petals }, (_, i) => svg`
      <g transform="rotate(${(360 / petals) * i})"><ellipse class="petal ${i < petals - left ? 'gone' : ''}" cy="-30" rx=${width} ry="19" /></g>`)}
    <circle class="eye" r=${eye} /></svg>`;
}

/** The name, with a daisy for an O. */
export const logo = (small = true) => html`
  <h1 class="logo ${small ? 'small' : ''}" aria-label="Popster"><span aria-hidden="true">P${flower(8)}pster</span></h1>`;

/** Big daisies peeking in from the edges of the start page. */
export const garden = html`<div class="garden" aria-hidden="true">${flower(9)}${flower(7)}${flower(8)}</div>`;
