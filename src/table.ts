import { html, nothing, render } from 'lit-html';
import { flower, logo } from './flower';
import { LIVES } from './game';
import type { Named, PublicView, Song } from './game';
import type { ToHost } from './net';
import { packs } from './songs';
import { canListen, listen } from './speech';

const BEST_KEY = 'popster.best';

type Field = 'title' | 'artist';

interface Options {
  isHost: boolean;
  send(msg: ToHost): void;
  /** Whatever this device needs below the timeline. */
  extras(): unknown;
}

/** 1.5 becomes 1½. */
const points = (n: number) => `${Math.floor(n) || (n % 1 ? '' : '0')}${n % 1 ? '½' : ''}`;

/** What everyone sees during the game, on the host and on the players' phones. */
export class Table {
  private view!: PublicView;
  private you: string | null = null;
  private deadline: number | null = null;
  private selected: number | null = null;
  private draft = { title: '', artist: '' };
  private listening: Field | null = null;
  private stopListening = () => {};
  private micProblem = '';
  private newBest = false;

  constructor(private root: HTMLElement, private options: Options) {
    setInterval(() => { if (this.deadline !== null) this.draw(); }, 200);
  }

  /** A new state arrived. */
  show(view: PublicView, you: string | null) {
    if (view.round !== this.view?.round) {
      this.selected = null;
      this.draft = { title: '', artist: '' };
      this.micProblem = '';
    }
    if (view.round !== this.view?.round || view.phase !== 'name') this.stopListening();
    if (view.solo && view.phase === 'over' && this.view?.phase !== 'over' && view.winners[0] === you) {
      const score = view.players.find((p) => p.id === you)!.score;
      this.newBest = score > Number(localStorage.getItem(BEST_KEY) ?? 0);
      if (this.newBest) localStorage.setItem(BEST_KEY, String(score));
    }
    this.view = view;
    this.you = you;
    this.deadline = view.remaining === null ? null : Date.now() + view.remaining;
    this.draw();
  }

  private get myTurn() { return this.you !== null && this.view.turnId === this.you; }
  private nameOf(id: string | null) { return this.view.players.find((p) => p.id === id)?.name ?? ''; }
  private who(id: string | null) { return id !== null && id === this.you ? 'You' : this.nameOf(id); }
  private list(ids: string[]) {
    const names = ids.map((id, i) => (i > 0 && id === this.you ? 'you' : this.who(id)));
    return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  }

  draw() {
    const v = this.view;
    const { isHost, send } = this.options;
    const guessing = v.phase === 'guess' && v.ready;
    const mayPlace = guessing && this.you !== null && !(this.you in v.claims) && (v.open || this.myTurn);
    const referee = isHost || this.myTurn;
    const mayGoOn = v.phase === 'reveal' && (referee || !!v.tied?.includes(this.you ?? ''));
    render(html`
      ${logo()}
      <ul class="players" aria-label="Scores">${v.players.map((p) => html`
        <li class="${this.isActive(p.id) ? 'turn' : ''} ${p.online ? '' : 'offline'}">
          <span>${p.name}${p.id === this.you ? ' (you)' : ''}${p.online ? '' : ', offline'}</span>
          <b>${points(p.score)}</b></li>`)}
      </ul>
      <div class="status ${v.phase === 'over' ? 'over' : ''}" role="status">${this.headline()}${this.lives()}</div>
      ${guessing ? this.timer() : nothing}
      ${v.phase === 'name' ? this.naming(referee) : nothing}
      ${v.phase === 'reveal' && v.result?.title ? this.scoring(referee) : nothing}
      ${mayGoOn ? html`<button id="next" ?disabled=${!v.upNext} @click=${() => send({ t: 'next', round: v.round })}>
        ${v.upNext ? { song: 'Next song', tiebreak: v.tied ? 'Next tie-break song' : 'Start the tie-break', result: v.solo ? 'See your score' : 'See who won' }[v.upNext]
          : 'Score title and artist first'}</button>` : nothing}
      ${v.phase === 'tiebreak' ? this.yearForm() : nothing}
      ${v.timeline.length ? this.timeline(mayPlace) : nothing}
      ${mayPlace && !v.open ? html`<div class="confirm">
        <button id="place" ?disabled=${this.selected === null} @click=${() => this.place(this.selected!)}>
          ${this.selected === null ? 'Pick a spot' : 'Place it here'}</button></div>` : nothing}
      ${this.options.extras()}`, this.root);
  }

  private isActive(id: string) {
    const v = this.view;
    if (v.phase === 'over') return v.winners.includes(id);
    return v.tied ? v.tied.includes(id) : id === v.turnId || (v.open && v.phase === 'guess');
  }

  private place(index: number) {
    this.options.send({ t: 'place', round: this.view.round, index });
  }

  // ---------- Headline ----------

  private headline() {
    const v = this.view;
    const last = v.lastRound ? html`<p class="note">Last round: everyone finishes their turn.</p>` : nothing;
    if (v.phase === 'lobby') return html`<h2>Waiting to start</h2>
      ${v.players.length === 1
        ? html`<p>Playing solo: ${LIVES} misplaced songs and it’s over.${this.best()} Anyone else can still join.</p>`
        : html`<p>First to ${v.target} ${v.target === 1 ? 'point' : 'points'} wins, once the round is finished.</p>`}
      <p>${packs.filter((p) => v.packs.includes(p.id)).map((p) => p.name).join(', ')}</p>`;
    if (v.phase === 'guess') {
      if (!v.ready) return html`<h2>Finding a song…</h2>${last}`;
      if (v.open) return this.you !== null && this.you in v.claims
        ? html`<h2>You’re in</h2><p>Waiting for the others.</p>${last}`
        : html`<h2>All in!</h2><p>${this.you ? 'Tap a free spot to take it. No changing your mind.' : 'Anyone can take a spot.'}</p>${last}`;
      return this.myTurn ? html`<h2>Your turn</h2><p>When did this song come out?</p>${last}`
        : html`<h2>${this.nameOf(v.turnId)} is listening</h2><p>Where would you put it?</p>${last}`;
    }
    if (v.phase === 'name') return this.myTurn
      ? html`<h2>${Object.keys(v.claims).length || v.open ? 'Now name it' : 'Time’s up! Name it'}</h2><p>${v.checkNames ? 'Title and artist, ½ point each.' : 'Say the title and artist out loud, ½ point each.'}</p>${last}`
      : html`<h2>${this.nameOf(v.turnId)} is naming the song</h2><p>Don’t give it away.</p>${last}`;
    if (v.phase === 'tiebreak') return html`<h2>Tie-break</h2>
      <p>${this.list(v.tied ?? [])}: which year is it? Closest wins.</p>`;
    if (v.phase === 'over' && v.solo) {
      const score = v.players.find((p) => p.id === v.winners[0])?.score ?? 0;
      return html`<h2>${this.newBest ? 'New best' : 'Game over'}: ${points(score)} ${score === 1 ? 'point' : 'points'}</h2>
        ${this.newBest ? nothing : html`<p>${this.best()}</p>`}${this.answer()}`;
    }
    if (v.phase === 'over') return html`<h2>${this.winnerLine()}</h2>${this.answer()}`;

    const right = v.result?.placements.filter((p) => p.correct).map((p) => p.playerId) ?? [];
    const title = v.result?.years.length ? 'Still a tie'
      : right.length ? `${this.list(right)} got it right`
      : v.result?.placements.length === 1 ? `${this.who(v.result.placements[0].playerId)} missed` : v.solo ? 'Too late' : 'Nobody got it';
    return html`<h2 class=${right.length ? 'right' : 'wrong'}>${title}</h2>${this.answer()}
      ${last}`;
  }

  private best() {
    const best = Number(localStorage.getItem(BEST_KEY) ?? 0);
    return best ? ` Your best is ${points(best)}.` : '';
  }

  /** Solo: a daisy for each miss you can still afford. */
  private lives() {
    const { solo, phase, misses } = this.view;
    if (!solo || phase === 'lobby' || phase === 'over') return nothing;
    const left = LIVES - misses;
    return html`<div class="lives" role="img" aria-label="${left} of ${LIVES} lives left">
      ${Array.from({ length: LIVES }, (_, i) => html`<span class=${i < left ? '' : 'lost'}>${flower(8)}</span>`)}</div>`;
  }

  private winnerLine() {
    const { winners } = this.view;
    const plural = winners.length > 1 || winners[0] === this.you;
    return `${this.list(winners)} ${plural ? 'win' : 'wins'}!`;
  }

  private answer() {
    const r = this.view.result;
    if (!r) return nothing;
    return html`<p class="answer"><b>${r.song.year}</b> ${r.song.title}, ${r.song.artist}</p>
      ${r.years.length ? html`<ul class="details">${r.years.map((y) =>
        html`<li>${this.who(y.playerId)}: ${y.year}, ${y.year === r.song.year ? 'exact' : `${Math.abs(y.year - r.song.year)} off`}</li>`)}</ul>` : nothing}`;
  }

  private timer() {
    if (this.deadline === null) return nothing;
    const left = Math.max(0, this.deadline - Date.now());
    const { seconds, open, solo } = this.view;
    return html`<div class="timer ${left < 5500 ? 'soon' : ''}">
      <div class="daisy">${flower(12, Math.ceil((left / (seconds * 1000)) * 12), 19)}<b>${Math.ceil(left / 1000)}</b></div><span>${open ? 'left to take a spot' : solo ? 'left to place it' : 'until all-in'}</span></div>`;
  }

  // ---------- Title and artist ----------

  private naming(referee: boolean) {
    const reveal = () => this.options.send({ t: 'reveal', round: this.view.round });
    if (this.view.checkNames && this.myTurn) return this.nameForm(reveal);
    return referee ? html`<button id="reveal" @click=${reveal}>Show the answer</button>` : nothing;
  }

  /** Yes or no for title and artist. Everyone sees it, the player on turn or the host sets it. */
  private scoring(referee: boolean) {
    const { result, round } = this.view;
    const row = (what: Field, label: string, n: Named | null) => {
      if (!n) return nothing;
      const button = (correct: boolean) => html`<button type="button" ?disabled=${!referee}
        aria-pressed=${n.correct === correct} aria-label="${label} right: ${correct ? 'yes' : 'no'}"
        @click=${() => this.options.send({ t: 'judge', round, what, correct })}>${correct ? 'Yes' : 'No'}</button>`;
      return html`<div class="score" id="score-${what}">
        <span>${label} right?${n.guess === null ? nothing : html`<small>${n.guess ? `“${n.guess}”` : 'No answer'}</small>`}</span>
        ${button(true)}${button(false)}</div>`;
    };
    return html`<div class="panel scoring">${row('artist', 'Artist', result!.artist)}${row('title', 'Title', result!.title)}</div>`;
  }

  private setName(field: Field, text: string) {
    this.draft[field] = text;
    this.options.send({ t: 'name', round: this.view.round, ...this.draft });
  }

  private toggleMic(field: Field) {
    if (this.listening === field) { this.stopListening(); return; }
    this.stopListening();
    this.listening = field;
    this.micProblem = '';
    this.options.send({ t: 'mic', on: true });
    this.stopListening = listen(this.view.lang ?? 'en-US',
      (text) => { this.setName(field, text); this.draw(); },
      (problem) => {
        this.listening = null;
        this.stopListening = () => {};
        this.micProblem = problem;
        this.options.send({ t: 'mic', on: false });
        this.draw();
      });
    this.draw();
  }

  private nameForm(reveal: () => void) {
    const input = (field: Field, label: string) => html`
      <div class="name">
        <label>${label} <input id=${field} maxlength="100" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go"
          .value=${this.draft[field]}
          @input=${(e: Event) => {
            if (this.listening) this.stopListening();
            this.setName(field, (e.target as HTMLInputElement).value);
          }} /></label>
        ${canListen ? html`<button type="button" class="mic" aria-pressed=${this.listening === field}
          aria-label="Say the ${field}" @click=${() => this.toggleMic(field)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></svg>
        </button>` : nothing}
      </div>`;
    return html`<form class="panel names" @submit=${(e: Event) => {
      e.preventDefault();
      this.stopListening();
      reveal();
    }}>
      ${input('artist', 'Artist')}${input('title', 'Title')}
      ${this.listening ? html`<p class="hint" role="status">Listening…</p>` : nothing}
      ${this.micProblem ? html`<p class="hint wrong" role="alert">${this.micProblem}</p>` : nothing}
      <button id="reveal">Show the answer</button>
    </form>`;
  }

  // ---------- Tie-break ----------

  private yearForm() {
    const v = this.view;
    if (!v.ready) return html`<p>Finding a song…</p>`;
    const waiting = (v.tied ?? []).filter((id) => !v.answered.includes(id));
    if (!this.you || !waiting.includes(this.you))
      return html`<p>Waiting for ${this.list(waiting)}.</p>`;
    return html`<form class="panel" id="year-form" @submit=${(e: Event) => {
      e.preventDefault();
      const year = Number(new FormData(e.target as HTMLFormElement).get('year'));
      this.options.send({ t: 'year', round: v.round, year });
    }}>
      <label>Year <input id="year" name="year" class="code" inputmode="numeric" pattern="[0-9]{4}" maxlength="4"
        title="Four digits" autocomplete="off" required /></label>
      <button>Lock in</button>
    </form>`;
  }

  // ---------- Timeline ----------

  private timeline(mayPlace: boolean) {
    const v = this.view;
    const label = (i: number) => {
      const a = v.timeline[i - 1]?.year, b = v.timeline[i]?.year;
      if (a === undefined) return `${b} or earlier`;
      if (b === undefined) return `${a} or later`;
      return a === b ? `${a}` : `${a} to ${b}`;
    };
    const owner = (i: number) => Object.keys(v.claims).find((id) => v.claims[id] === i);
    const tap = (i: number) => { if (v.open) this.place(i); else { this.selected = i; this.draw(); } };
    const gap = (i: number) => {
      const taken = owner(i);
      if (v.phase === 'name' ? !taken : v.phase !== 'guess' || !v.ready || !(mayPlace || v.open)) return nothing;
      return html`<li class="spot ${taken || (!v.open && this.selected === i) ? 'open' : ''}">${flower(6)}<button class="gap ${taken ? 'taken' : ''}" data-index=${i} ?disabled=${!!taken || !mayPlace}
        aria-pressed=${!v.open && this.selected === i} @click=${() => tap(i)}>
        ${label(i)}${taken ? html`: <b>${this.who(taken)}</b>` : nothing}</button></li>`;
    };
    const isNew = (s: Song) => v.result?.placements.some((p) => p.correct)
      && v.result.song.title === s.title && v.result.song.artist === s.artist;
    return html`<ol class="timeline" aria-label="Timeline">${gap(0)}${v.timeline.map((s, i) => html`
      <li class="card d${Math.floor(s.year / 10) % 10} ${isNew(s) ? 'new' : ''}">
        ${flower(6 + (s.title.length % 4))}<b>${s.year}</b><span>${s.title}<small>${s.artist}</small></span></li>${gap(i + 1)}`)}</ol>`;
  }
}
