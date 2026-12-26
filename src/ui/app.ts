import type { AudioEngine } from '../audio/engine';
import { filterNormToFreq } from '../audio/safety';
import { renderProjectToWav, sanitizeWavFilename } from '../audio/wav';
import { PRESETS } from '../music/presets';
import { getScaleRowLabels, ROOT_NAMES, SCALE_LABELS } from '../music/scale';
import { encodeStateToHash } from '../music/share';
import { MAX_BPM, MIN_BPM } from '../music/timing';
import type { Store } from '../state/store';
import {
  ALL_TRACKS,
  BAR_LENGTHS,
  BASS_BASE_OCTAVE,
  DRUM_TRACKS,
  NOTE_ROWS,
  PATTERN_LABELS,
  PATTERNS,
  SCALES,
  STEPS,
  SYNTH_BASE_OCTAVE,
  TRACK_LABELS,
  type BarLength,
  type DrumStep,
  type DrumTrackId,
  type ProjectState,
  type ScaleId,
  type TrackId,
} from '../state/types';

type ViewTab = 'drums' | 'bass' | 'synth' | 'mix';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

type SvgShape = {
  tag: 'path' | 'rect' | 'polygon' | 'polyline' | 'line';
  attrs: Record<string, string>;
};

function createSvgIcon(shapes: readonly SvgShape[], className?: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.classList.add(className);
  for (const s of shapes) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', s.tag);
    for (const [k, v] of Object.entries(s.attrs)) {
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  }
  return svg;
}

export class FreebeatApp {
  private root: HTMLElement;
  private store: Store;
  private engine: AudioEngine;

  // Persistent DOM references (single-mount, zero innerHTML regeneration)
  private powerLed!: HTMLElement;
  private presetSelect!: HTMLSelectElement;
  private undoBtn!: HTMLButtonElement;
  private shareBtn!: HTMLButtonElement;
  private wavBtn!: HTMLButtonElement;
  private playBtn!: HTMLButtonElement;
  private bpmInput!: HTMLInputElement;
  private swingSlider!: HTMLInputElement;
  private swingVal!: HTMLElement;

  private barLengthSelect!: HTMLSelectElement;
  private barGrid!: HTMLElement;
  private patternBtns: HTMLButtonElement[] = [];
  private chainBtn!: HTMLButtonElement;
  private copyBtn!: HTMLButtonElement;
  private clearBtn!: HTMLButtonElement;

  private wavDialog!: HTMLDialogElement;
  private wavNameInput!: HTMLInputElement;
  private wavCancelBtn!: HTMLButtonElement;
  private wavSaveBtn!: HTMLButtonElement;

  private rootSelect!: HTMLSelectElement;
  private scaleSelect!: HTMLSelectElement;

  private tabBtns = {} as Record<ViewTab, HTMLButtonElement>;
  private viewPanels = {} as Record<ViewTab, HTMLElement>;
  private stageModeBtn!: HTMLButtonElement;
  private stageTieBtn!: HTMLButtonElement;
  private stageOctBtn!: HTMLButtonElement;
  private stageHint!: HTMLElement;

  private stepLeds: HTMLElement[] = [];
  private drumLabels = {} as Record<DrumTrackId, HTMLElement>;
  private drumCells = {} as Record<DrumTrackId, HTMLButtonElement[]>;
  private bassLabels: HTMLElement[] = [];
  private bassCells: HTMLButtonElement[][] = []; // [degree][step]
  private synthLabels: HTMLElement[] = [];
  private synthCells: HTMLButtonElement[][] = []; // [degree][step]

  private mixSliders = {} as Record<TrackId, HTMLInputElement>;
  private mixVals = {} as Record<TrackId, HTMLElement>;
  private muteBtns = {} as Record<TrackId, HTMLButtonElement>;

  private filterSlider!: HTMLInputElement;
  private filterVal!: HTMLElement;
  private delaySlider!: HTMLInputElement;
  private delayVal!: HTMLElement;
  private reverbSlider!: HTMLInputElement;
  private reverbVal!: HTMLElement;

  // UI local state
  private activeTab: ViewTab = 'drums';
  private drumAccentMode = false;
  private bassAccentMode = false;
  private bassTieMode = false;
  private synthChordMode = false;
  private synthTieMode = false;
  private copyArmedFrom: number | null = null;
  private lastPlayheadStep = -1;
  private lastPlayingPattern = -1;
  private rafId: number | null = null;

  // Pointer drag-paint state
  private paintActive = false;
  private paintTargetValue: DrumStep | boolean = 0;
  private paintTrack: DrumTrackId | 'bass' | 'synth' | null = null;
  private paintLastDegree = -1;
  private paintLastStep = -1;
  private paintStartX = 0;
  private paintStartY = 0;
  private paintMoved = false;
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressFired = false;

  constructor(root: HTMLElement, store: Store, engine: AudioEngine) {
    this.root = root;
    this.store = store;
    this.engine = engine;

    this.mount();
    this.bindGlobalEvents();
    this.renderState(this.store.getState());

    this.store.subscribe((state) => {
      this.engine.syncState(state);
      this.renderState(state);
    });
  }

  private mount(): void {
    const shell = el('div', 'po-shell');

    // 1. Top bar
    const topbar = el('header', 'po-topbar');
    const brand = el('div', 'po-brand');
    this.powerLed = el('span', 'po-led');
    const brandText = el('span', '', 'freebeat');
    brand.append(this.powerLed, brandText);

    this.presetSelect = el('select', 'po-select po-preset-select');
    this.presetSelect.setAttribute('aria-label', 'Preset');
    for (const p of PRESETS) {
      const opt = el('option', '', p.label);
      opt.value = p.id;
      this.presetSelect.append(opt);
    }
    const customOpt = el('option', '', 'Custom');
    customOpt.value = 'custom';
    customOpt.disabled = true;
    customOpt.hidden = true;
    this.presetSelect.append(customOpt);

    this.undoBtn = el('button', 'po-btn po-icon-btn');
    this.undoBtn.type = 'button';
    this.undoBtn.setAttribute('aria-label', 'Undo');
    this.undoBtn.title = 'Undo (Ctrl+Z)';
    this.undoBtn.append(
      createSvgIcon([
        {
          tag: 'polyline',
          attrs: {
            points: '9 14 4 9 9 4',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          },
        },
        {
          tag: 'path',
          attrs: {
            d: 'M20 20v-7a4 4 0 0 0-4-4H4',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          },
        },
      ]),
    );

    this.shareBtn = el('button', 'po-btn po-icon-btn');
    this.shareBtn.type = 'button';
    this.shareBtn.setAttribute('aria-label', 'Share link');
    this.shareBtn.title = 'Share link';
    this.shareBtn.append(
      createSvgIcon([
        {
          tag: 'path',
          attrs: {
            d: 'M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.2 4.7',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          },
        },
        {
          tag: 'path',
          attrs: {
            d: 'M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07L12.8 19.3',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          },
        },
      ]),
    );

    this.wavBtn = el('button', 'po-btn po-icon-btn');
    this.wavBtn.type = 'button';
    this.wavBtn.setAttribute('aria-label', 'Download WAV');
    this.wavBtn.title = 'Download WAV';
    this.wavBtn.append(
      createSvgIcon([
        {
          tag: 'path',
          attrs: {
            d: 'M12 3v12',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
          },
        },
        {
          tag: 'polyline',
          attrs: {
            points: '7 10 12 15 17 10',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          },
        },
        {
          tag: 'path',
          attrs: {
            d: 'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          },
        },
      ]),
    );

    topbar.append(brand, this.presetSelect, this.undoBtn, this.shareBtn, this.wavBtn);

    // 2. Unified Transport + Scale Lock row
    const transport = el('section', 'po-transport');
    this.playBtn = el('button', 'po-btn po-play');
    this.playBtn.type = 'button';
    this.playBtn.setAttribute('aria-label', 'Play');
    this.playBtn.title = 'Play / Stop';
    this.playBtn.append(
      createSvgIcon(
        [{ tag: 'polygon', attrs: { points: '6,4 20,12 6,20', fill: 'currentColor' } }],
        'po-icon-play',
      ),
      createSvgIcon(
        [{ tag: 'rect', attrs: { x: '6', y: '6', width: '12', height: '12', rx: '1.5', fill: 'currentColor' } }],
        'po-icon-stop',
      ),
    );

    const bpmGroup = el('div', 'po-bpm-group');
    const bpmLbl = el('span', 'po-label', 'BPM');
    this.bpmInput = el('input', 'po-num');
    this.bpmInput.type = 'number';
    this.bpmInput.min = String(MIN_BPM);
    this.bpmInput.max = String(MAX_BPM);
    this.bpmInput.step = '1';
    this.bpmInput.setAttribute('aria-label', 'BPM');
    bpmGroup.append(bpmLbl, this.bpmInput);

    const keyControls = el('div', 'po-key-controls');
    this.rootSelect = el('select', 'po-select');
    this.rootSelect.setAttribute('aria-label', 'Root key');
    ROOT_NAMES.forEach((name, idx) => {
      const opt = el('option', '', name);
      opt.value = String(idx);
      this.rootSelect.append(opt);
    });
    this.scaleSelect = el('select', 'po-select');
    this.scaleSelect.setAttribute('aria-label', 'Scale');
    for (const sc of SCALES) {
      const opt = el('option', '', SCALE_LABELS[sc]);
      opt.value = sc;
      this.scaleSelect.append(opt);
    }
    keyControls.append(this.rootSelect, this.scaleSelect);

    transport.append(this.playBtn, bpmGroup, keyControls);

    // 3. Bars / Chain section (1–16 numbered bars, 4/8/16 lengths)
    const patRow = el('section', 'po-bar-section');
    const barHead = el('div', 'po-bar-head');

    this.barLengthSelect = el('select', 'po-select po-bar-select');
    this.barLengthSelect.setAttribute('aria-label', 'Bar count');
    for (const len of BAR_LENGTHS) {
      const opt = el('option', '', `${len} BARS`);
      opt.value = String(len);
      this.barLengthSelect.append(opt);
    }

    const patActions = el('div', 'po-pat-actions');
    this.chainBtn = el('button', 'po-btn', 'CHAIN');
    this.chainBtn.type = 'button';
    this.copyBtn = el('button', 'po-btn', 'COPY');
    this.copyBtn.type = 'button';
    this.clearBtn = el('button', 'po-btn', 'CLR');
    this.clearBtn.type = 'button';
    patActions.append(this.chainBtn, this.copyBtn, this.clearBtn);
    barHead.append(this.barLengthSelect, patActions);

    this.barGrid = el('div', 'po-bar-grid');
    for (let i = 0; i < PATTERNS; i++) {
      const btn = el('button', 'po-btn po-pat-btn', PATTERN_LABELS[i]);
      btn.type = 'button';
      if (Math.floor(i / 4) % 2 === 1) btn.classList.add('is-alt-group');
      btn.addEventListener('click', () => this.onPatternClick(i));
      this.patternBtns.push(btn);
      this.barGrid.append(btn);
    }
    patRow.append(barHead, this.barGrid);

    // View tabs
    const tabs = el('nav', 'po-tabs');
    const tabDefs: Array<{ id: ViewTab; label: string }> = [
      { id: 'drums', label: 'DRUMS' },
      { id: 'bass', label: 'BASS' },
      { id: 'synth', label: 'SYNTH' },
      { id: 'mix', label: 'MIX' },
    ];
    for (const t of tabDefs) {
      const btn = el('button', 'po-btn po-tab', t.label);
      btn.type = 'button';
      btn.addEventListener('click', () => this.switchTab(t.id));
      this.tabBtns[t.id] = btn;
      tabs.append(btn);
    }

    // 5. Stage (playhead LEDs + 4 views)
    const stage = el('main', 'po-stage');
    const stageHead = el('div', 'po-stage-head');
    const stageModes = el('div', 'po-stage-modes');
    this.stageHint = el('span', 'po-label', 'HOLD=ACC');
    this.stageModeBtn = el('button', 'po-btn po-mode-toggle', 'ACC');
    this.stageModeBtn.type = 'button';
    this.stageTieBtn = el('button', 'po-btn po-mode-toggle', 'TIE');
    this.stageTieBtn.type = 'button';
    this.stageOctBtn = el('button', 'po-btn po-mode-toggle', 'LO');
    this.stageOctBtn.type = 'button';
    this.stageOctBtn.title = 'Jump octave';
    stageModes.append(this.stageModeBtn, this.stageTieBtn, this.stageOctBtn);
    stageHead.append(stageModes, this.stageHint);

    // Playhead LED bar
    const ledBar = el('div', 'po-grid-row po-led-bar');
    ledBar.append(el('span', ''));
    for (let s = 0; s < STEPS; s++) {
      const led = el('div', 'po-step-led');
      if (s % 4 === 0) led.classList.add('is-beat');
      if (s > 0 && s % 4 === 0) led.classList.add('po-beat-gap');
      this.stepLeds.push(led);
      ledBar.append(led);
    }

    // Drums view
    const drumsView = el('div', 'po-view');
    for (const track of DRUM_TRACKS) {
      const row = el('div', 'po-grid-row po-drum-row');
      const label = el('button', 'po-row-label', TRACK_LABELS[track]);
      label.type = 'button';
      label.addEventListener('click', () => {
        void this.engine.previewDrum(track, this.drumAccentMode);
      });
      this.drumLabels[track] = label;
      row.append(label);

      const cells: HTMLButtonElement[] = [];
      for (let s = 0; s < STEPS; s++) {
        const pad = el('button', 'po-pad');
        pad.type = 'button';
        pad.dataset.kind = 'drum';
        pad.dataset.track = track;
        pad.dataset.step = String(s);
        if (Math.floor(s / 4) % 2 === 1) pad.classList.add('is-beat');
        if (s > 0 && s % 4 === 0) pad.classList.add('po-beat-gap');
        cells.push(pad);
        row.append(pad);
      }
      this.drumCells[track] = cells;
      drumsView.append(row);
    }
    this.viewPanels.drums = drumsView;

    // Bass & Synth views (12 rows high -> low)
    this.viewPanels.bass = this.buildRollView('bass');
    this.viewPanels.synth = this.buildRollView('synth');

    // Mix view
    const mixView = el('div', 'po-view po-mix-list');
    for (const track of ALL_TRACKS) {
      const row = el('div', 'po-mix-row');
      const name = el('span', 'po-mix-name', TRACK_LABELS[track]);
      const slider = el('input', 'po-slider');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.step = '1';
      slider.setAttribute('aria-label', `${TRACK_LABELS[track]} volume`);
      if (track === 'bass') slider.classList.add('accent-cyan');
      else if (track === 'synth') slider.classList.add('accent-amber');
      else slider.classList.add('accent-orange');

      slider.addEventListener('input', () => {
        this.store.setTrackVolume(track, Number(slider.value) / 100);
      });

      const val = el('span', 'po-mix-val', '80');
      const muteBtn = el('button', 'po-btn po-mute-btn', 'M');
      muteBtn.type = 'button';
      muteBtn.addEventListener('click', () => {
        this.store.toggleTrackMute(track);
      });

      this.mixSliders[track] = slider;
      this.mixVals[track] = val;
      this.muteBtns[track] = muteBtn;
      row.append(name, slider, val, muteBtn);
      mixView.append(row);
    }
    this.viewPanels.mix = mixView;

    stage.append(stageHead, ledBar, drumsView, this.viewPanels.bass, this.viewPanels.synth, mixView);

    // 6. Groove & FX 2×2 grid (lives inside MIX tab)
    const fxBar = el('div', 'po-fx');

    const makeFxCol = (
      labelText: string,
      accent: string,
      onChange: (norm: number) => void,
    ): { col: HTMLElement; slider: HTMLInputElement; val: HTMLElement } => {
      const col = el('div', 'po-fx-col');
      const head = el('div', 'po-fx-head');
      const lbl = el('span', 'po-label', labelText);
      const val = el('span', 'po-val', '0%');
      head.append(lbl, val);
      const slider = el('input', `po-slider ${accent}`);
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.step = '1';
      slider.setAttribute('aria-label', labelText);
      slider.addEventListener('input', () => onChange(Number(slider.value) / 100));
      col.append(head, slider);
      return { col, slider, val };
    };

    const flt = makeFxCol('FILTER', 'accent-orange', (v) => this.store.setFx('filter', v));
    this.filterSlider = flt.slider;
    this.filterVal = flt.val;

    const swgCol = el('div', 'po-fx-col');
    const swgHead = el('div', 'po-fx-head');
    swgHead.append(el('span', 'po-label', 'SWING'));
    this.swingVal = el('span', 'po-val', '0%');
    swgHead.append(this.swingVal);
    this.swingSlider = el('input', 'po-slider');
    this.swingSlider.type = 'range';
    this.swingSlider.min = '0';
    this.swingSlider.max = '60';
    this.swingSlider.step = '1';
    this.swingSlider.setAttribute('aria-label', 'Swing');
    swgCol.append(swgHead, this.swingSlider);

    const dly = makeFxCol('DLY', 'accent-cyan', (v) => this.store.setFx('delay', v));
    this.delaySlider = dly.slider;
    this.delayVal = dly.val;

    const rev = makeFxCol('REV', 'accent-amber', (v) => this.store.setFx('reverb', v));
    this.reverbSlider = rev.slider;
    this.reverbVal = rev.val;

    fxBar.append(flt.col, swgCol, dly.col, rev.col);
    mixView.append(el('div', 'po-mix-divider'), fxBar);

    // OLED WAV filename dialog (single-mount)
    this.wavDialog = document.createElement('dialog');
    this.wavDialog.className = 'po-dialog';
    const wavForm = document.createElement('form');
    wavForm.method = 'dialog';
    wavForm.className = 'po-dialog-form';
    const wavTitle = el('div', 'po-dialog-title', 'EXPORT WAV');
    const wavInputRow = el('div', 'po-dialog-input-row');
    this.wavNameInput = document.createElement('input');
    this.wavNameInput.type = 'text';
    this.wavNameInput.className = 'po-dialog-input';
    this.wavNameInput.maxLength = 64;
    this.wavNameInput.autocomplete = 'off';
    this.wavNameInput.spellcheck = false;
    this.wavNameInput.setAttribute('aria-label', 'WAV filename');
    wavInputRow.append(this.wavNameInput, el('span', 'po-dialog-ext', '.wav'));

    const wavActions = el('div', 'po-dialog-actions');
    this.wavCancelBtn = el('button', 'po-btn', 'CANCEL');
    this.wavCancelBtn.type = 'button';
    this.wavSaveBtn = el('button', 'po-btn is-active', 'SAVE');
    this.wavSaveBtn.type = 'submit';
    this.wavSaveBtn.value = 'save';
    wavActions.append(this.wavCancelBtn, this.wavSaveBtn);
    wavForm.append(wavTitle, wavInputRow, wavActions);
    this.wavDialog.append(wavForm);

    shell.append(topbar, transport, patRow, tabs, stage, this.wavDialog);
    this.root.append(shell);
    this.switchTab('drums');
  }

  private buildRollView(track: 'bass' | 'synth'): HTMLElement {
    const view = el('div', 'po-view po-roll');
    const labels: HTMLElement[] = new Array(NOTE_ROWS);
    const cells: HTMLButtonElement[][] = Array.from({ length: NOTE_ROWS }, () => new Array(STEPS));

    for (let deg = NOTE_ROWS - 1; deg >= 0; deg--) {
      const row = el('div', 'po-grid-row po-roll-row');
      const label = el('button', 'po-row-label', 'C');
      label.type = 'button';
      label.addEventListener('click', () => {
        void this.engine.previewNote(track, deg, {
          accent: track === 'bass' ? this.bassAccentMode : false,
          chord: track === 'synth' ? this.synthChordMode : false,
        });
      });
      labels[deg] = label;
      row.append(label);

      for (let s = 0; s < STEPS; s++) {
        const cell = el('button', 'po-note');
        cell.type = 'button';
        cell.dataset.kind = track;
        cell.dataset.degree = String(deg);
        cell.dataset.step = String(s);
        if (Math.floor(s / 4) % 2 === 1) cell.classList.add('is-beat');
        if (s > 0 && s % 4 === 0) cell.classList.add('po-beat-gap');
        cells[deg][s] = cell;
        row.append(cell);
      }
      view.append(row);
    }

    if (track === 'bass') {
      this.bassLabels = labels;
      this.bassCells = cells;
    } else {
      this.synthLabels = labels;
      this.synthCells = cells;
    }
    return view;
  }

  private bindGlobalEvents(): void {
    this.presetSelect.addEventListener('change', () => {
      this.copyArmedFrom = null;
      this.store.loadPreset(this.presetSelect.value);
      if (this.activeTab === 'bass' || this.activeTab === 'synth') {
        this.autoCenterRoll(this.activeTab);
      }
    });

    this.undoBtn.addEventListener('click', () => {
      this.store.undo();
    });
    this.shareBtn.addEventListener('click', () => this.onShare());
    this.wavBtn.addEventListener('click', () => this.openWavDialog());
    this.wavCancelBtn.addEventListener('click', () => this.wavDialog.close('cancel'));
    this.wavDialog.addEventListener('close', () => {
      if (this.wavDialog.returnValue === 'save') {
        void this.performWavExport(this.wavNameInput.value);
      }
      this.wavDialog.returnValue = '';
    });

    this.barLengthSelect.addEventListener('change', () => {
      this.copyArmedFrom = null;
      this.store.setBarCount(Number(this.barLengthSelect.value) as BarLength);
    });

    this.playBtn.addEventListener('click', () => void this.togglePlay());

    this.bpmInput.addEventListener('change', () => {
      const parsed = Number(this.bpmInput.value);
      if (Number.isFinite(parsed)) this.store.setBpm(parsed);
      this.bpmInput.value = String(this.store.getState().bpm);
    });

    this.swingSlider.addEventListener('input', () => {
      this.store.setSwing(Number(this.swingSlider.value));
    });

    this.chainBtn.addEventListener('click', () => this.store.toggleChain());
    this.copyBtn.addEventListener('click', () => {
      if (this.copyArmedFrom !== null) {
        this.copyArmedFrom = null;
      } else {
        this.copyArmedFrom = this.store.getState().activePattern;
      }
      this.renderState(this.store.getState());
    });
    this.clearBtn.addEventListener('click', () => {
      this.copyArmedFrom = null;
      const scope = this.activeTab === 'mix' ? 'all' : this.activeTab;
      this.store.clearPatternScope(this.store.getState().activePattern, scope);
    });

    this.rootSelect.addEventListener('change', () => {
      this.store.setRoot(Number(this.rootSelect.value));
    });
    this.scaleSelect.addEventListener('change', () => {
      this.store.setScale(this.scaleSelect.value as ScaleId);
    });

    this.stageModeBtn.addEventListener('click', () => {
      if (this.activeTab === 'drums') this.drumAccentMode = !this.drumAccentMode;
      else if (this.activeTab === 'bass') this.bassAccentMode = !this.bassAccentMode;
      else if (this.activeTab === 'synth') this.synthChordMode = !this.synthChordMode;
      this.renderModeButton();
    });

    this.stageTieBtn.addEventListener('click', () => {
      if (this.activeTab === 'bass') this.bassTieMode = !this.bassTieMode;
      else if (this.activeTab === 'synth') this.synthTieMode = !this.synthTieMode;
      this.renderModeButton();
    });

    this.stageOctBtn.addEventListener('click', () => {
      if (this.activeTab !== 'bass' && this.activeTab !== 'synth') return;
      const panel = this.viewPanels[this.activeTab];
      const maxScroll = Math.max(0, panel.scrollHeight - panel.clientHeight);
      const isNearTop = panel.scrollTop < maxScroll * 0.5;
      panel.scrollTop = isNearTop ? maxScroll : 0;
      this.updateOctBtnLabel();
    });

    this.viewPanels.bass.addEventListener('scroll', () => this.updateOctBtnLabel(), { passive: true });
    this.viewPanels.synth.addEventListener('scroll', () => this.updateOctBtnLabel(), { passive: true });

    // Pointer drag-painting on drums / bass / synth grids
    const grids = [this.viewPanels.drums, this.viewPanels.bass, this.viewPanels.synth];
    for (const grid of grids) {
      grid.addEventListener('pointerdown', (e) => this.onGridPointerDown(e));
      grid.addEventListener('contextmenu', (e) => this.onGridContextMenu(e));
    }

    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', () => this.onPointerUp());
    window.addEventListener('pointercancel', () => this.onPointerUp());

    window.addEventListener('keydown', (e) => {
      if (this.wavDialog.open) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.store.redo();
        else this.store.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.store.redo();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        void this.togglePlay();
      }
    });

    window.addEventListener('hashchange', () => {
      if (window.location.hash) {
        if (this.store.applyHashState(window.location.hash)) {
          if (this.activeTab === 'bass' || this.activeTab === 'synth') {
            this.autoCenterRoll(this.activeTab);
          }
        }
      }
    });

    window.addEventListener('pageshow', () => {
      if (!this.engine.isPlaying()) {
        this.stopRaf();
        this.clearPlayhead();
        this.playBtn.setAttribute('aria-label', 'Play');
        this.playBtn.classList.remove('is-playing');
        this.powerLed.classList.remove('is-playing');
      }
    });
  }

  private onPatternClick(idx: number): void {
    if (this.copyArmedFrom !== null) {
      const from = this.copyArmedFrom;
      this.copyArmedFrom = null;
      this.store.copyPattern(from, idx);
      return;
    }
    this.store.setActivePattern(idx);
    this.engine.jumpToPattern(idx);
  }

  private switchTab(tab: ViewTab): void {
    this.activeTab = tab;
    (Object.keys(this.tabBtns) as ViewTab[]).forEach((t) => {
      this.tabBtns[t].classList.toggle('is-active', t === tab);
      this.viewPanels[t].classList.toggle('is-visible', t === tab);
    });
    this.renderModeButton();
    this.renderState(this.store.getState());
    if (tab === 'bass' || tab === 'synth') {
      this.autoCenterRoll(tab);
    }
  }

  private autoCenterRoll(track: 'bass' | 'synth'): void {
    const panel = this.viewPanels[track];
    const maxScroll = panel.scrollHeight - panel.clientHeight;
    if (maxScroll <= 0) {
      this.updateOctBtnLabel();
      return;
    }
    const state = this.store.getState();
    const steps = state.patterns[state.activePattern][track];
    let sum = 0;
    let count = 0;
    for (const n of steps) {
      if (n !== null) {
        sum += n.degree;
        count++;
      }
    }
    if (count === 0) {
      // Default to lower octave (degrees 0..11) for empty rolls
      panel.scrollTop = maxScroll;
    } else {
      const avgDeg = sum / count;
      const ratioFromTop = 1 - avgDeg / (NOTE_ROWS - 1);
      const target = ratioFromTop * panel.scrollHeight - panel.clientHeight / 2;
      panel.scrollTop = Math.max(0, Math.min(maxScroll, target));
    }
    this.updateOctBtnLabel();
  }

  private updateOctBtnLabel(): void {
    if (this.activeTab !== 'bass' && this.activeTab !== 'synth') return;
    const panel = this.viewPanels[this.activeTab];
    const maxScroll = Math.max(0, panel.scrollHeight - panel.clientHeight);
    const isNearTop = panel.scrollTop < maxScroll * 0.5;
    this.stageOctBtn.textContent = isNearTop ? 'OCT ↓' : 'OCT ↑';
  }

  private renderModeButton(): void {
    const show = this.activeTab !== 'mix';
    const isMelodic = this.activeTab === 'bass' || this.activeTab === 'synth';
    this.stageModeBtn.style.visibility = show ? 'visible' : 'hidden';
    this.stageModeBtn.classList.remove('is-amber', 'is-cyan', 'is-active');
    this.stageTieBtn.style.display = isMelodic ? '' : 'none';
    this.stageTieBtn.classList.remove('is-mint');
    this.stageOctBtn.style.display = isMelodic ? '' : 'none';

    if (this.activeTab === 'drums') {
      this.stageModeBtn.textContent = 'ACC/OPN';
      this.stageModeBtn.classList.toggle('is-amber', this.drumAccentMode);
      this.stageHint.textContent = 'DRAG · HOLD=ACC';
    } else if (this.activeTab === 'bass') {
      this.stageModeBtn.textContent = 'ACCENT';
      this.stageModeBtn.classList.toggle('is-cyan', this.bassAccentMode);
      this.stageTieBtn.textContent = 'TIE';
      this.stageTieBtn.classList.toggle('is-mint', this.bassTieMode);
      this.stageHint.textContent = 'DRAG=TIE';
      this.updateOctBtnLabel();
    } else if (this.activeTab === 'synth') {
      this.stageModeBtn.textContent = 'CHORD';
      this.stageModeBtn.classList.toggle('is-amber', this.synthChordMode);
      this.stageTieBtn.textContent = 'TIE';
      this.stageTieBtn.classList.toggle('is-mint', this.synthTieMode);
      this.stageHint.textContent = 'DRAG=TIE';
      this.updateOctBtnLabel();
    } else {
      this.stageHint.textContent = 'MIX · FX';
    }
  }

  private onGridPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = (e.target as HTMLElement | null)?.closest('[data-kind]') as HTMLElement | null;
    if (!target) return;

    e.preventDefault();
    const state = this.store.getState();
    const patIdx = state.activePattern;
    const kind = target.dataset.kind;
    const step = Number(target.dataset.step);
    this.longPressFired = false;
    this.paintStartX = e.clientX;
    this.paintStartY = e.clientY;
    this.paintMoved = false;

    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }

    // Batch entire drag/tap edit gesture into a single Undo snapshot
    this.store.checkpoint();

    if (kind === 'drum') {
      const track = target.dataset.track as DrumTrackId;
      const current = state.patterns[patIdx].drums[track][step];
      const next: DrumStep = current === 0 ? (this.drumAccentMode ? 2 : 1) : 0;

      this.paintActive = true;
      this.paintTrack = track;
      this.paintTargetValue = next;
      this.paintLastStep = step;
      this.paintLastDegree = -1;
      this.store.setDrumStep(patIdx, track, step, next);
      if (next > 0) void this.engine.previewDrum(track, next === 2);

      // Long-press toggles accent/open directly on touch devices
      this.longPressTimer = setTimeout(() => {
        this.longPressFired = true;
        this.paintActive = false;
        const latest = this.store.getState().patterns[patIdx].drums[track][step];
        const toggled: DrumStep = latest === 2 ? 1 : 2;
        this.store.setDrumStep(patIdx, track, step, toggled);
        void this.engine.previewDrum(track, toggled === 2);
      }, 320);
      return;
    }

    if (kind === 'bass' || kind === 'synth') {
      const degree = Number(target.dataset.degree);
      const trackSteps = kind === 'bass' ? state.patterns[patIdx].bass : state.patterns[patIdx].synth;
      const existing = trackSteps[step];
      const sameNote = existing !== null && existing.degree === degree;
      const accent = kind === 'bass' ? this.bassAccentMode : false;
      const chord = kind === 'synth' ? this.synthChordMode : false;
      const tieMode = kind === 'bass' ? this.bassTieMode : this.synthTieMode;
      const prev = step > 0 ? trackSteps[step - 1] : null;
      const prevMatchesSame =
        prev !== null &&
        prev.degree === degree &&
        (kind === 'bass' ? prev.accent === accent : prev.chord === chord);

      this.paintActive = true;
      this.paintTrack = kind;
      this.paintLastDegree = degree;
      this.paintLastStep = step;

      if (sameNote) {
        const prevMatchesExisting =
          prev !== null &&
          prev.degree === existing.degree &&
          (kind === 'bass' ? prev.accent === existing.accent : prev.chord === existing.chord);
        if (tieMode && prevMatchesExisting) {
          this.paintTargetValue = true;
          const toggled = { ...existing, tie: !existing.tie };
          if (kind === 'bass') this.store.setBassStep(patIdx, step, toggled);
          else this.store.setSynthStep(patIdx, step, toggled);
        } else {
          this.paintTargetValue = false;
          if (kind === 'bass') this.store.setBassStep(patIdx, step, null);
          else this.store.setSynthStep(patIdx, step, null);
        }
      } else {
        this.paintTargetValue = true;
        const tie = tieMode && prevMatchesSame;
        const note = { degree, accent, chord, tie };
        if (kind === 'bass') this.store.setBassStep(patIdx, step, note);
        else this.store.setSynthStep(patIdx, step, note);
        if (!tie) {
          void this.engine.previewNote(kind, degree, { accent, chord });
        }
      }

      if (kind === 'bass') {
        this.longPressTimer = setTimeout(() => {
          this.longPressFired = true;
          this.paintActive = false;
          const latest = this.store.getState().patterns[patIdx].bass[step];
          const accent = latest && latest.degree === degree ? !latest.accent : true;
          this.store.setBassStep(patIdx, step, { degree, accent, chord: false });
          void this.engine.previewNote('bass', degree, { accent });
        }, 320);
      } else {
        this.longPressTimer = setTimeout(() => {
          this.longPressFired = true;
          this.paintActive = false;
          const latest = this.store.getState().patterns[patIdx].synth[step];
          const chord = latest && latest.degree === degree ? !latest.chord : true;
          this.store.setSynthStep(patIdx, step, { degree, accent: false, chord });
          void this.engine.previewNote('synth', degree, { chord });
        }, 320);
      }
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.paintActive || !this.paintTrack) return;
    if (this.longPressFired) return;

    const hit = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const cell = hit?.closest('[data-kind]') as HTMLElement | null;

    if (!this.paintMoved) {
      const dist = Math.hypot(e.clientX - this.paintStartX, e.clientY - this.paintStartY);
      const cellChanged =
        cell !== null &&
        ((cell.dataset.kind === 'drum' &&
          (cell.dataset.track !== this.paintTrack || Number(cell.dataset.step) !== this.paintLastStep)) ||
          (cell.dataset.kind !== 'drum' &&
            (cell.dataset.kind !== this.paintTrack ||
              Number(cell.dataset.degree) !== this.paintLastDegree ||
              Number(cell.dataset.step) !== this.paintLastStep)));
      if (dist <= 6 && !cellChanged) return;
      this.paintMoved = true;
      if (this.longPressTimer !== null) {
        clearTimeout(this.longPressTimer);
        this.longPressTimer = null;
      }
    }

    if (!cell) return;

    const state = this.store.getState();
    const patIdx = state.activePattern;
    const step = Number(cell.dataset.step);

    if (cell.dataset.kind === 'drum' && cell.dataset.track === this.paintTrack) {
      const val = this.paintTargetValue as DrumStep;
      const drumTrack = this.paintTrack as DrumTrackId;
      if (step !== this.paintLastStep && this.paintLastStep >= 0) {
        const dir = step > this.paintLastStep ? 1 : -1;
        for (let s = this.paintLastStep + dir; dir > 0 ? s <= step : s >= step; s += dir) {
          this.store.setDrumStep(patIdx, drumTrack, s, val);
        }
      } else {
        this.store.setDrumStep(patIdx, drumTrack, step, val);
      }
      this.paintLastStep = step;
    } else if (cell.dataset.kind === this.paintTrack && (this.paintTrack === 'bass' || this.paintTrack === 'synth')) {
      const degree = Number(cell.dataset.degree);
      if (this.paintTargetValue === true) {
        if (step === this.paintLastStep && degree === this.paintLastDegree) return;
        const accent = this.paintTrack === 'bass' ? this.bassAccentMode : false;
        const chord = this.paintTrack === 'synth' ? this.synthChordMode : false;
        const tieMode = this.paintTrack === 'bass' ? this.bassTieMode : this.synthTieMode;
        const trackSteps =
          this.paintTrack === 'bass' ? state.patterns[patIdx].bass : state.patterns[patIdx].synth;

        if (degree === this.paintLastDegree && step > this.paintLastStep && this.paintLastStep >= 0) {
          // Horizontal rightward drag on the same pitch row automatically ties (interpolating fast drags)
          for (let s = this.paintLastStep + 1; s <= step; s++) {
            const prev = s > 0 ? trackSteps[s - 1] : null;
            const prevMatchesSame =
              prev !== null &&
              prev.degree === degree &&
              (this.paintTrack === 'bass' ? prev.accent === accent : prev.chord === chord);
            const note = { degree, accent, chord, tie: prevMatchesSame };
            if (this.paintTrack === 'bass') this.store.setBassStep(patIdx, s, note);
            else this.store.setSynthStep(patIdx, s, note);
          }
        } else {
          const prev = step > 0 ? trackSteps[step - 1] : null;
          const prevMatchesSame =
            prev !== null &&
            prev.degree === degree &&
            (this.paintTrack === 'bass' ? prev.accent === accent : prev.chord === chord);
          const note = { degree, accent, chord, tie: tieMode && prevMatchesSame };
          if (this.paintTrack === 'bass') this.store.setBassStep(patIdx, step, note);
          else this.store.setSynthStep(patIdx, step, note);
        }

        this.paintLastDegree = degree;
        this.paintLastStep = step;
      } else {
        if (step !== this.paintLastStep && this.paintLastStep >= 0) {
          const dir = step > this.paintLastStep ? 1 : -1;
          for (let s = this.paintLastStep + dir; dir > 0 ? s <= step : s >= step; s += dir) {
            if (this.paintTrack === 'bass') this.store.setBassStep(patIdx, s, null);
            else this.store.setSynthStep(patIdx, s, null);
          }
        } else {
          if (this.paintTrack === 'bass') this.store.setBassStep(patIdx, step, null);
          else this.store.setSynthStep(patIdx, step, null);
        }
        this.paintLastDegree = degree;
        this.paintLastStep = step;
      }
    }
  }

  private onPointerUp(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    this.paintActive = false;
    this.paintTrack = null;
  }

  private onGridContextMenu(e: MouseEvent): void {
    const target = (e.target as HTMLElement | null)?.closest('[data-kind]') as HTMLElement | null;
    if (!target) return;
    e.preventDefault();
    this.store.checkpoint();
    const state = this.store.getState();
    const patIdx = state.activePattern;
    const step = Number(target.dataset.step);
    const kind = target.dataset.kind;

    if (kind === 'drum') {
      const track = target.dataset.track as DrumTrackId;
      const cur = state.patterns[patIdx].drums[track][step];
      const next: DrumStep = cur === 2 ? 1 : 2;
      this.store.setDrumStep(patIdx, track, step, next);
      void this.engine.previewDrum(track, next === 2);
    } else if (kind === 'synth') {
      const degree = Number(target.dataset.degree);
      const cur = state.patterns[patIdx].synth[step];
      const chord = cur && cur.degree === degree ? !cur.chord : true;
      this.store.setSynthStep(patIdx, step, { degree, accent: false, chord });
      void this.engine.previewNote('synth', degree, { chord });
    } else if (kind === 'bass') {
      const degree = Number(target.dataset.degree);
      const cur = state.patterns[patIdx].bass[step];
      const accent = cur && cur.degree === degree ? !cur.accent : true;
      this.store.setBassStep(patIdx, step, { degree, accent, chord: false });
      void this.engine.previewNote('bass', degree, { accent });
    }
  }

  private async togglePlay(): Promise<void> {
    if (this.engine.isPlaying()) {
      this.engine.stop();
      this.stopRaf();
      this.clearPlayhead();
      this.playBtn.setAttribute('aria-label', 'Play');
      this.playBtn.classList.remove('is-playing');
      this.powerLed.classList.remove('is-playing');
    } else {
      await this.engine.start();
      this.playBtn.setAttribute('aria-label', 'Stop');
      this.playBtn.classList.add('is-playing');
      this.powerLed.classList.add('is-playing');
      this.startRaf();
    }
  }

  private startRaf(): void {
    if (this.rafId !== null) return;
    const tick = (): void => {
      if (!this.engine.isPlaying()) {
        this.rafId = null;
        return;
      }
      const ev = this.engine.getVisualStep();
      if (ev) {
        if (ev.patternIndex !== this.lastPlayingPattern) {
          this.updatePlayingPatternLed(ev.patternIndex);
          const state = this.store.getState();
          // Pause auto-follow while dragging notes or selecting a COPY target
          if (
            state.chain &&
            ev.patternIndex !== state.activePattern &&
            !this.paintActive &&
            this.copyArmedFrom === null
          ) {
            this.store.setActivePattern(ev.patternIndex, false);
          }
        }
        if (ev.step !== this.lastPlayheadStep) {
          this.updatePlayheadStep(ev.step);
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopRaf(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private updatePlayheadStep(step: number): void {
    const prev = this.lastPlayheadStep;
    if (prev >= 0 && prev < STEPS) {
      this.stepLeds[prev].classList.remove('is-playhead');
      for (const t of DRUM_TRACKS) this.drumCells[t][prev].classList.remove('is-playhead');
      for (let d = 0; d < NOTE_ROWS; d++) {
        this.bassCells[d][prev].classList.remove('is-playhead');
        this.synthCells[d][prev].classList.remove('is-playhead');
      }
    }
    this.lastPlayheadStep = step;
    if (step >= 0 && step < STEPS) {
      this.stepLeds[step].classList.add('is-playhead');
      for (const t of DRUM_TRACKS) this.drumCells[t][step].classList.add('is-playhead');
      for (let d = 0; d < NOTE_ROWS; d++) {
        this.bassCells[d][step].classList.add('is-playhead');
        this.synthCells[d][step].classList.add('is-playhead');
      }
    }
  }

  private updatePlayingPatternLed(patternIndex: number): void {
    if (this.lastPlayingPattern >= 0 && this.lastPlayingPattern < PATTERNS) {
      this.patternBtns[this.lastPlayingPattern].classList.remove('is-playing');
    }
    this.lastPlayingPattern = patternIndex;
    if (patternIndex >= 0 && patternIndex < PATTERNS) {
      this.patternBtns[patternIndex].classList.add('is-playing');
    }
  }

  private clearPlayhead(): void {
    this.updatePlayheadStep(-1);
    this.updatePlayingPatternLed(-1);
  }

  private onShare(): void {
    const hash = encodeStateToHash(this.store.getState());
    try {
      window.history.replaceState(null, '', hash);
    } catch {
      window.location.hash = hash;
    }
    const url = window.location.href;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      void navigator.clipboard.writeText(url).catch(() => {});
    }
  }

  private openWavDialog(): void {
    if (this.wavBtn.disabled) return;
    const state = this.store.getState();
    const defaultName = `freebeat-${state.bpm}bpm-${state.chain ? `${state.barCount}bars` : `bar${state.activePattern + 1}`}`;
    this.wavNameInput.value = defaultName;
    if (typeof this.wavDialog.showModal === 'function') {
      this.wavDialog.showModal();
      this.wavNameInput.focus();
      this.wavNameInput.select();
    } else {
      const entered = window.prompt('WAV filename', defaultName);
      if (entered !== null) {
        void this.performWavExport(entered);
      }
    }
  }

  private async performWavExport(rawName: string): Promise<void> {
    if (this.wavBtn.disabled) return;
    this.wavBtn.disabled = true;
    this.wavBtn.classList.add('is-busy');
    try {
      const state = this.store.getState();
      const defaultName = `freebeat-${state.bpm}bpm`;
      const filename = sanitizeWavFilename(rawName, defaultName);
      const blob = await renderProjectToWav(state);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Keep icon intact; release button state below
    } finally {
      this.wavBtn.classList.remove('is-busy');
      this.wavBtn.disabled = false;
    }
  }

  private renderState(state: ProjectState): void {
    // Top / transport
    this.undoBtn.disabled = !this.store.canUndo();
    if (this.presetSelect.value !== state.presetId) {
      this.presetSelect.value = state.presetId;
    }
    if (document.activeElement !== this.bpmInput) {
      this.bpmInput.value = String(state.bpm);
    }
    this.swingSlider.value = String(state.swing);
    this.swingVal.textContent = `${state.swing}%`;

    // Bars (1–16) & Chain
    this.barLengthSelect.value = String(state.barCount);
    this.barGrid.classList.toggle('is-8', state.barCount === 8);
    this.barGrid.classList.toggle('is-16', state.barCount === 16);
    for (let i = 0; i < PATTERNS; i++) {
      const btn = this.patternBtns[i];
      const p = state.patterns[i];
      const isEmpty =
        !DRUM_TRACKS.some((d) => p.drums[d].some((v) => v > 0)) &&
        !p.bass.some((n) => n !== null) &&
        !p.synth.some((n) => n !== null);
      btn.classList.toggle('is-hidden', i >= state.barCount);
      btn.classList.toggle('is-empty', isEmpty);
      btn.classList.toggle('is-selected', i === state.activePattern);
      btn.classList.toggle('is-copy-target', this.copyArmedFrom !== null && i !== this.copyArmedFrom);
    }
    this.chainBtn.classList.toggle('is-active', state.chain);
    this.copyBtn.classList.toggle('is-amber', this.copyArmedFrom !== null);

    // Scale lock
    this.rootSelect.value = String(state.root);
    this.scaleSelect.value = state.scale;

    const pattern = state.patterns[state.activePattern];

    // Drums grid (class toggle only)
    for (const track of DRUM_TRACKS) {
      this.drumLabels[track].classList.toggle('is-muted', state.mixer[track].muted);
      const steps = pattern.drums[track];
      for (let s = 0; s < STEPS; s++) {
        const cell = this.drumCells[track][s];
        const val = steps[s];
        cell.classList.toggle('is-on', val === 1);
        cell.classList.toggle('is-accent', val === 2);
      }
    }

    // Bass roll
    const bassRowInfo = getScaleRowLabels(state.root, state.scale, BASS_BASE_OCTAVE, NOTE_ROWS);
    for (let d = 0; d < NOTE_ROWS; d++) {
      const lbl = this.bassLabels[d];
      lbl.textContent = bassRowInfo[d].label;
      lbl.classList.toggle('is-root', bassRowInfo[d].midi % 12 === state.root);
      lbl.classList.toggle('is-muted', state.mixer.bass.muted);
    }
    for (let s = 0; s < STEPS; s++) {
      const note = pattern.bass[s];
      const prev = s > 0 ? pattern.bass[s - 1] : null;
      const next = s < STEPS - 1 ? pattern.bass[s + 1] : null;
      const tieLeft =
        note !== null &&
        Boolean(note.tie) &&
        prev !== null &&
        prev.degree === note.degree &&
        prev.accent === note.accent;
      const tieRight =
        note !== null &&
        next !== null &&
        Boolean(next.tie) &&
        next.degree === note.degree &&
        next.accent === note.accent;
      for (let d = 0; d < NOTE_ROWS; d++) {
        const cell = this.bassCells[d][s];
        const active = note !== null && note.degree === d;
        cell.classList.toggle('is-bass-on', active);
        cell.classList.toggle('is-accent', active && note.accent);
        cell.classList.toggle('is-tie-left', active && tieLeft);
        cell.classList.toggle('is-tie-right', active && tieRight);
        cell.classList.toggle('is-beat-bridge', active && tieRight && s % 4 === 3);
      }
    }

    // Synth roll
    const synthRowInfo = getScaleRowLabels(state.root, state.scale, SYNTH_BASE_OCTAVE, NOTE_ROWS);
    for (let d = 0; d < NOTE_ROWS; d++) {
      const lbl = this.synthLabels[d];
      lbl.textContent = synthRowInfo[d].label;
      lbl.classList.toggle('is-root', synthRowInfo[d].midi % 12 === state.root);
      lbl.classList.toggle('is-muted', state.mixer.synth.muted);
    }
    for (let s = 0; s < STEPS; s++) {
      const note = pattern.synth[s];
      const prev = s > 0 ? pattern.synth[s - 1] : null;
      const next = s < STEPS - 1 ? pattern.synth[s + 1] : null;
      const tieLeft =
        note !== null &&
        Boolean(note.tie) &&
        prev !== null &&
        prev.degree === note.degree &&
        prev.chord === note.chord;
      const tieRight =
        note !== null &&
        next !== null &&
        Boolean(next.tie) &&
        next.degree === note.degree &&
        next.chord === note.chord;
      for (let d = 0; d < NOTE_ROWS; d++) {
        const cell = this.synthCells[d][s];
        const active = note !== null && note.degree === d;
        cell.classList.toggle('is-synth-on', active);
        cell.classList.toggle('is-chord', active && note.chord);
        cell.classList.toggle('is-tie-left', active && tieLeft);
        cell.classList.toggle('is-tie-right', active && tieRight);
        cell.classList.toggle('is-beat-bridge', active && tieRight && s % 4 === 3);
      }
    }

    // Mixer
    for (const track of ALL_TRACKS) {
      const ch = state.mixer[track];
      const pct = Math.round(ch.volume * 100);
      this.mixSliders[track].value = String(pct);
      this.mixVals[track].textContent = String(pct);
      this.muteBtns[track].classList.toggle('is-muted', ch.muted);
    }

    // FX strip
    const fltPct = Math.round(state.fx.filter * 100);
    const fltHz = Math.round(filterNormToFreq(state.fx.filter));
    this.filterSlider.value = String(fltPct);
    this.filterVal.textContent = fltHz >= 1000 ? `${(fltHz / 1000).toFixed(1)}k` : `${fltHz}`;

    const dlyPct = Math.round(state.fx.delay * 100);
    this.delaySlider.value = String(dlyPct);
    this.delayVal.textContent = `${dlyPct}%`;

    const revPct = Math.round(state.fx.reverb * 100);
    this.reverbSlider.value = String(revPct);
    this.reverbVal.textContent = `${revPct}%`;
  }
}
