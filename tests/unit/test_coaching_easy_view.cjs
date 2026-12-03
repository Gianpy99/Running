const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

class Element {
  constructor() {
    this.innerHTML = '';
    this.listeners = {};
    this.attributes = {};
    this.classes = new Set();
    this.classList = {
      toggle: name => {
        if (this.classes.has(name)) { this.classes.delete(name); return false; }
        this.classes.add(name);
        return true;
      }
    };
  }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { this.focused = true; }
  click() {
    if (!this.disabled) this.listeners.click({currentTarget: this});
  }
}

function setup() {
  const elements = new Map();
  const get = selector => {
    if (!elements.has(selector)) elements.set(selector, new Element());
    return elements.get(selector);
  };
  const content = new Element();
  content.querySelector = selector => {
    const attribute = selector.startsWith('.') ? 'class' : 'id';
    if (!content.innerHTML.includes(`${attribute}="${selector.slice(1)}"`)) return null;
    return get(selector);
  };
  const context = vm.createContext({
    document: {getElementById: get, addEventListener() {}},
    escapeHtml: value => String(value ?? '').replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  });
  vm.runInContext(readFileSync(join(__dirname, '..', '..', 'backend', 'app', 'api', 'static', 'coaching.js'), 'utf8'), context);
  return {context, content, get};
}

function review(action = 'train') {
  return {
    kind: 'next_training', generated_at: '2026-10-20T08:00:00Z',
    model: 'test', prompt_version: 'test',
    feature_snapshot: {safety: {readiness: {level: 'amber', recommendation: 'Keep it easy.'}}},
    output: {
      analysis: 'Full guidance', questions: ['How do your legs feel?'],
      next_session: {
        action, date: '2026-10-20', title: '<Easy & steady>', duration_min: 30,
        rationale: 'Recover <first>',
        steps: action === 'rest' || action === 'ask' ? [] : [
          {phase: 'warmup', duration_min: 5, target: 'Walk <then> jog'},
          {phase: 'easy', duration_min: 20, target: 'Conversational pace'},
          {phase: 'cooldown', duration_min: 5, target: 'Walk home'}
        ]
      }
    }
  };
}

test('easy view uses saved phases, escapes text and supports bounded manual navigation', () => {
  const {context, content, get} = setup();
  const saved = review();
  const original = JSON.stringify(saved);
  context.showCoachingEasyView(content, saved, () => {});
  assert.match(content.innerHTML, /&lt;Easy &amp; steady&gt;/);
  assert.match(content.innerHTML, /Saved readiness: amber/);
  assert.match(content.innerHTML, /not a live assessment/);
  assert.match(content.innerHTML, /no timer or automatic phase changes/);
  assert.ok(content.innerHTML.indexOf('id="coachPreviousStep"') < content.innerHTML.indexOf('class="coach-run-details"'));
  assert.ok(content.innerHTML.indexOf('id="coachNextStep"') < content.innerHTML.indexOf('class="coach-run-details"'));
  assert.ok(content.innerHTML.indexOf('id="coachExitEasy"') > content.innerHTML.indexOf('class="coach-run-details"'));
  assert.ok(content.innerHTML.indexOf('id="coachLargeText"') > content.innerHTML.indexOf('class="coach-run-details"'));
  const step = get('#coachRunStep');
  assert.match(step.innerHTML, /Phase 1 of 3/);
  assert.match(step.innerHTML, /0-5 min into run/);
  assert.match(step.innerHTML, /Walk &lt;then&gt; jog/);
  assert.equal(get('#coachPreviousStep').disabled, true);
  get('#coachNextStep').click();
  assert.match(step.innerHTML, /Phase 2 of 3/);
  assert.match(step.innerHTML, /5-25 min into run/);
  assert.match(step.innerHTML, /Conversational pace/);
  get('#coachNextStep').click();
  assert.match(step.innerHTML, /cooldown/);
  assert.match(step.innerHTML, /25-30 min into run/);
  assert.equal(get('#coachNextStep').disabled, true);
  get('#coachNextStep').click();
  assert.match(step.innerHTML, /Phase 3 of 3/);
  get('#coachPreviousStep').click();
  assert.match(step.innerHTML, /Phase 2 of 3/);
  assert.equal(JSON.stringify(saved), original);
});

test('easy view shows cumulative ranges without floating-point minute artifacts', () => {
  const {context, content, get} = setup();
  const saved = review();
  saved.output.next_session.steps = [
    {phase: 'warmup', duration_min: 0.1, target: 'Walk'},
    {phase: 'work', duration_min: 0.2, target: 'Run'},
    {phase: 'cooldown', duration_min: 1.7, target: 'Walk'}
  ];
  context.showCoachingEasyView(content, saved, () => {});
  get('#coachNextStep').click();
  get('#coachNextStep').click();
  assert.match(get('#coachRunStep').innerHTML, /0.3-2 min into run/);
});

test('single-phase training disables both navigation directions', () => {
  const {context, content, get} = setup();
  const saved = review('easy');
  saved.output.next_session.steps = [saved.output.next_session.steps[0]];
  context.showCoachingEasyView(content, saved, () => {});
  assert.equal(get('#coachPreviousStep').disabled, true);
  assert.equal(get('#coachNextStep').disabled, true);
});

test('large-text toggle is reversible and returning restores full guidance and focus', () => {
  const {context, content, get} = setup();
  const saved = review();
  context.showCoachingReview(content, saved, () => {});
  get('#coachEasyView').click();
  const toggle = get('#coachLargeText');
  toggle.click();
  assert.equal(toggle.attributes['aria-pressed'], 'true');
  assert.equal(get('.coach-run-view').classes.has('coach-run-larger'), true);
  toggle.click();
  assert.equal(toggle.attributes['aria-pressed'], 'false');
  get('#coachExitEasy').click();
  assert.match(content.innerHTML, /Full guidance/);
  assert.equal(get('#coachEasyView').focused, true);
  assert.doesNotMatch(content.innerHTML, /class="coach-run-view"/);
});

for (const action of ['rest', 'ask']) {
  test(`${action} advice does not become a runnable workout`, () => {
    const {context, content, get} = setup();
    context.showCoachingEasyView(content, review(action), () => {});
    assert.doesNotMatch(content.innerHTML, /id="coachNextStep"/);
    assert.match(get('#coachRunStep').innerHTML, action === 'rest' ? /Rest/ : /Clarification needed/);
    assert.match(get('#coachRunStep').innerHTML, /Recover &lt;first&gt;/);
    assert.match(get('#coachRunStep').innerHTML, /How do your legs feel/);
  });
}

test('workout feedback without a next session has no easy-view entry', () => {
  const {context, content} = setup();
  const saved = review();
  saved.kind = 'workout_feedback';
  saved.output.next_session = null;
  context.showCoachingReview(content, saved, () => {});
  assert.doesNotMatch(content.innerHTML, /id="coachEasyView"/);
  assert.doesNotMatch(content.innerHTML, /id="coachCompleteTraining"/);
});

test('running advice offers completion while rest and clarification do not', () => {
  for (const action of ['train', 'easy', 'rest', 'ask']) {
    const {context, content} = setup();
    context.showCoachingReview(content, review(action), () => {});
    if (['train', 'easy'].includes(action)) assert.match(content.innerHTML, /Training done - log effort/);
    else assert.doesNotMatch(content.innerHTML, /id="coachCompleteTraining"/);
  }
});

test('completed advice shows pending or attached status without another completion', () => {
  for (const awaiting of [true, false]) {
    const {context, content} = setup();
    const saved = review();
    saved.completed_workout = {workout_id: 'completed-test', start_time: saved.generated_at, awaiting_tcx: awaiting};
    context.showCoachingReview(content, saved, () => {});
    assert.match(content.innerHTML, /Training done - view workout/);
    assert.match(content.innerHTML, awaiting ? /TCX still to attach/ : /TCX attached/);
  }
});
