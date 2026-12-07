(() => {
  const select = id => document.getElementById(id);
  const inputs = { goal: select('goal'), train: select('train'), replay: select('replay'), baseline: select('baseline') };
  const progress = select('progress');
  const status = select('status');
  const number = new Intl.NumberFormat('es', { maximumFractionDigits: 2 });
  const format = value => number.format(value);
  const attributeNumber = new Intl.NumberFormat('es', { maximumFractionDigits: 4 });
  const deltaNumber = new Intl.NumberFormat('es', { maximumFractionDigits: 4, signDisplay: 'exceptZero' });
  const SEED = 10493;
  const ROUNDS = 22;
  const TRAINING_SPEED = 6;
  const selection = new Set([0, 1, 2]);
  const teams = ['A', 'B'];
  const colors = ['#64ded2', '#ffad72'];
  const attributes = select('attributes');
  const history = [];
  const charts = [...document.querySelectorAll('[data-chart]')];
  const testButton = select('test');
  let worker = null;
  let animation = 0;
  let learned = null;
  let testAnimation = 0;

  const canvases = [...document.querySelectorAll('[data-canvas]')].map(canvas => canvas.getContext('2d'));
  const metric = selector => [...document.querySelectorAll(selector)];
  const testCanvases = metric('[data-test-arena]').map(canvas => canvas.getContext('2d'));
  const testHeights = metric('[data-test-height]');
  const heights = metric('[data-height]');
  const errors = metric('[data-error]');
  const roundLabels = metric('[data-round]');

  function draw(ctx, squares, goal, color, obstacles = []) {
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = '#101820';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.strokeStyle = '#1d2b34';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    for (let x = 0; x < WIDTH; x += 22) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, FLOOR);
    }
    for (let y = FLOOR; y > 0; y -= SIZE) {
      ctx.moveTo(0, y);
      ctx.lineTo(WIDTH, y);
    }
    ctx.stroke();

    ctx.strokeStyle = '#344652';
    ctx.beginPath();
    ctx.moveTo(CENTER, 0);
    ctx.lineTo(CENTER, FLOOR);
    ctx.stroke();
    ctx.fillStyle = '#192630';
    ctx.fillRect(0, FLOOR, WIDTH, HEIGHT - FLOOR);
    ctx.strokeStyle = '#58717b';
    ctx.beginPath();
    ctx.moveTo(0, FLOOR);
    ctx.lineTo(WIDTH, FLOOR);
    ctx.stroke();

    const yGoal = FLOOR - goal * SIZE;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.65;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(0, yGoal);
    ctx.lineTo(WIDTH, yGoal);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.font = 'bold 10px ui-monospace, monospace';
    ctx.fillStyle = '#101820';
    ctx.fillRect(WIDTH - 70, yGoal - 19, 61, 16);
    ctx.fillStyle = color;
    ctx.fillText('META ' + goal, WIDTH - 64, yGoal - 8);

    for (const { left, width, height, clearance } of obstacles) {
      const top = FLOOR - clearance - height;
      ctx.fillStyle = '#685a81';
      ctx.fillRect(left, top, width, height);
      ctx.fillStyle = '#dac3fb';
      ctx.fillRect(left, top, width, 2);
    }
    for (const [x, y, active, stacked] of squares) {
      ctx.globalAlpha = active || stacked ? 1 : 0.62;
      ctx.fillStyle = color;
      ctx.fillRect(x - SIZE / 2, y - SIZE / 2, SIZE, SIZE);
      ctx.fillStyle = active ? '#13212a' : '#426368';
      ctx.fillRect(x - 4, y - 3, 2, 2);
      ctx.fillRect(x + 2, y - 3, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  const goalValue = () => inputs.goal.validity.valid ? inputs.goal.valueAsNumber : 8;

  function renderFrame(team, goal, squares, score) {
    draw(canvases[team], squares, goal, colors[team]);
    heights[team].textContent = format(score.height);
    errors[team].textContent = deltaNumber.format(score.error);
  }

  function resetView() {
    cancelAnimationFrame(animation);
    animation = 0;
    const goal = goalValue();
    canvases.forEach((ctx, team) => draw(ctx, createArena(BASE, SEED, goal).frame(), goal, colors[team]));
    heights.forEach(node => { node.textContent = '—'; });
    errors.forEach(node => { node.textContent = '—'; });
    showValues([BASE, BASE], 'Valores iniciales');
  }

  const limits = 'El entrenamiento probó 22 combinaciones en dos pistas libres para una sola meta. Los obstáculos son nuevos para ambos equipos. Al variar tres atributos a la vez, esta prueba no permite aislar el efecto de cada uno.';
  const presets = [
    { goal: 4, a: [3, 4, 5], expected: 'A', why: 'El frenado y la estabilidad podrían ayudar a mantener una torre baja.' },
    { goal: 7, a: [3, 4, 5], expected: 'B', why: 'El salto y el agarre podrían facilitar la subida a los niveles superiores.' },
    { goal: 10, a: [0, 2, 4], expected: 'A', why: 'Combinar salto, agarre y estabilidad podría ayudar a sostener una torre alta.' },
  ];
  function matchingPreset() {
    return presets.find(p => p.goal === goalValue() && p.a.length === selection.size && p.a.every(i => selection.has(i)));
  }
  for (const preset of presets) {
    const card = document.createElement('article');
    const title = document.createElement('h3');
    title.textContent = 'Meta de ' + preset.goal + ' bloques';
    card.append(title);
    teams.forEach((team, index) => {
      const line = document.createElement('p');
      const names = ATTRIBUTES.filter((_, i) => preset.a.includes(i) === (index === 0)).map(attr => attr[1]);
      line.textContent = 'Equipo ' + team + ' · ' + names.join(', ');
      card.append(line);
    });
    const prediction = document.createElement('p');
    prediction.textContent = 'Predicción: equipo ' + preset.expected + '. ' + preset.why;
    const load = document.createElement('button');
    load.textContent = 'Cargar meta ' + preset.goal;
    load.addEventListener('click', () => {
      inputs.goal.value = preset.goal;
      selection.clear();
      preset.a.forEach(i => selection.add(i));
      invalidate();
      updateControls();
      status.textContent = 'Prueba cargada. Predicción: equipo ' + preset.expected + '.';
    });
    card.append(prediction, load);
    select('presets').append(card);
  }

  function showComparison(rows, goal) {
    select('comparison-method').textContent = 'Ambos equipos entrenaron para la meta ' + goal +
      '. Conservamos sus parámetros y repetimos la pista libre con las mismas posiciones iniciales en cada meta. La tabla muestra el error absoluto en bloques. Un error menor que el inicial cuenta como mejora.';
    const body = select('comparison-rows');
    body.replaceChildren();
    const improved = [0, 0];
    for (const { goal, initial, trained } of rows) {
      const row = body.insertRow();
      row.insertCell().textContent = goal;
      row.insertCell().textContent = initial;
      trained.forEach((value, team) => {
        if (value < initial) improved[team]++;
        const change = value === initial ? 'igual' : value < initial ? 'mejora' : 'empeora';
        row.insertCell().textContent = value + ' · ' + change;
      });
    }
    select('comparison-total').textContent = 'Metas con mejora: equipo A, ' + improved[0] + ' de ' + rows.length +
      '. Equipo B, ' + improved[1] + ' de ' + rows.length + '.';
    select('comparison').hidden = false;
  }

  function invalidate() {
    select('comparison').hidden = true;
    select('reason').hidden = true;
    cancelAnimationFrame(testAnimation);
    testAnimation = 0;
    learned = null;
    history.length = 0;
    select('history').hidden = true;
    select('evaluation').hidden = true;
    testButton.disabled = true;
    inputs.replay.disabled = true;
    inputs.baseline.disabled = true;
    status.textContent = 'Listo para entrenar.';
    resetView();
  }

  for (const [, title, explanation] of ATTRIBUTES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'attribute';
    const copy = document.createElement('span');
    copy.className = 'attr-copy';
    const desc = document.createElement('small');
    desc.textContent = explanation;
    copy.append(title, desc);
    const tag = document.createElement('span');
    button.append(copy, tag);
    const index = attributes.children.length;
    button.addEventListener('click', () => {
      if (selection.has(index)) selection.delete(index);
      else if (selection.size < 3) selection.add(index);
      else {
        status.textContent = 'Quita primero un atributo del equipo A para hacer el intercambio.';
        return;
      }
      invalidate();
      updateControls();
    });
    attributes.append(button);
  }

  function updateControls() {
    [...attributes.children].forEach((button, index) => {
      const isA = selection.has(index);
      const tag = button.lastElementChild;
      tag.className = 'tag ' + (isA ? 'cyan' : 'orange');
      tag.textContent = isA ? 'A' : 'B';
      button.setAttribute('aria-pressed', String(isA));
      button.disabled = worker !== null;
    });
    select('count-a').textContent = 'A ' + selection.size + '/3';
    select('count-b').textContent = 'B ' + (ATTRIBUTES.length - selection.size) + '/3';
    inputs.train.disabled = worker !== null || selection.size !== 3 || !inputs.goal.validity.valid;
    inputs.goal.disabled = worker !== null;
    select('presets').querySelectorAll('button').forEach(button => { button.disabled = worker !== null; });
    testButton.disabled = !learned || worker !== null;
    inputs.replay.disabled = testButton.disabled;
    inputs.baseline.disabled = testButton.disabled;
  }

  function showValues(values, label, previousValues) {
    select('values-phase').textContent = label;
    const rows = ATTRIBUTES.map(([key, title], index) => {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = title;
      row.append(heading);
      values.forEach((profile, team) => {
        const cell = document.createElement('td');
        const detail = document.createElement('small');
        const trained = selection.has(index) === (team === 0);
        const value = profile[key];
        const formatted = attributeNumber.format(value);
        const previous = previousValues?.[team][key] ?? value;
        cell.className = team === 0 ? 'cyan' : 'orange';
        if (!trained) detail.textContent = 'Fijo';
        else if (formatted !== attributeNumber.format(previous)) {
          const difference = (Math.round(value * 10000) - Math.round(previous * 10000)) / 10000;
          detail.textContent = deltaNumber.format(difference);
          detail.className = 'value-changed';
        }
        cell.append(formatted, detail);
        row.append(cell);
      });
      return row;
    });
    select('values').replaceChildren(...rows);
  }

  function play(profiles, baseline = false) {
    cancelAnimationFrame(animation);
    const goal = goalValue();
    const arenas = profiles.map(profile => createArena(profile, SEED, goal));
    const summaries = () => arenas.map(arena => arena.result());
    const peaks = [1, 1];
    select('reason').hidden = true;
    let tick = 0;
    let start;
    showValues(profiles, baseline ? 'Valores iniciales' : 'Valores de la prueba final');
    status.textContent = baseline ? 'Reproduciendo el intento inicial.' : 'Reproduciendo el intento tras entrenar.';
    function frame(now) {
      start ??= now;
      const targetTick = Math.min(STEPS, Math.floor((now - start) * HZ / 1000));
      while (tick < targetTick) {
        arenas.forEach((arena, team) => {
          arena.step();
          peaks[team] = Math.max(peaks[team], arena.result().height);
        });
        tick += 1;
      }
      const scores = summaries();
      arenas.forEach((arena, team) => renderFrame(team, goal, arena.frame(), scores[team]));
      if (tick < STEPS) {
        animation = requestAnimationFrame(frame);
        return;
      }
      const [a, b] = scores;
      const distanceA = Math.abs(a.error);
      const distanceB = Math.abs(b.error);
      if (baseline) {
        status.textContent = 'Intento inicial finalizado.';
      } else if (distanceA === distanceB) {
        status.textContent = distanceA === 0 ? 'Empate. Ambos equipos alcanzaron la altura exacta.' :
          'Empate. Ambos equipos quedaron a la misma distancia de la meta.';
      } else {
        const winner = distanceA < distanceB ? 0 : 1;
        status.textContent = 'El equipo ' + teams[winner] + ' terminó más cerca de la meta.';
      }
      const reason = select('reason');
      const details = scores.map((score, team) => 'Equipo ' + teams[team] + ': altura máxima ' + peaks[team] +
        ', altura final ' + score.height + ', distancia a la meta ' + Math.abs(score.error) + '.');
      const preset = matchingPreset();
      if (preset && !baseline) {
        const outcome = distanceA === distanceB ? 'hubo empate' : 'ganó el equipo ' + teams[Number(distanceB < distanceA)];
        details.push('Se esperaba al equipo ' + preset.expected + ' y ' + outcome + '.');
      }
      reason.textContent = details.join(' ') + ' ' + limits;
      reason.hidden = false;
    }
    animation = requestAnimationFrame(frame);
  }

  function plotAttempt(trials) {
    history.push(trials.map(trial => trial.meanError));
    const ceiling = Math.max(2, 2 * Math.ceil(Math.max(...history.flat()) / 2));
    const x = i => 28 + 314 * i / (ROUNDS - 1);
    const y = value => 108 - 94 * value / ceiling;
    charts.forEach((svg, team) => {
      svg.replaceChildren();
      function add(tag, attrs, label) {
        const node = document.createElementNS(svg.namespaceURI, tag);
        for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
        if (label !== undefined) node.textContent = label;
        svg.append(node);
        return node;
      }
      for (const tick of [0, ceiling / 2, ceiling]) {
        add('line', { x1: 28, x2: 342, y1: y(tick), y2: y(tick), stroke: '#344652' });
        add('text', { x: 21, y: y(tick) + 4, 'text-anchor': 'end' }, format(tick));
      }
      for (const run of [1, 11, ROUNDS]) {
        add('text', { x: x(run - 1), y: 126, 'text-anchor': 'middle' }, run);
      }
      add('text', { x: 185, y: 141, 'text-anchor': 'middle' }, 'Intento');
      let best = Infinity;
      const line = history.map((pair, i) => {
        best = Math.min(best, pair[team]);
        return i === 0 ? 'M' + x(i) + ' ' + y(best) : 'H' + x(i) + 'V' + y(best);
      });
      add('path', { d: line.join(' '), fill: 'none', stroke: 'currentColor', 'stroke-width': 2 });
      history.forEach((pair, i) => {
        const dot = add('circle', { cx: x(i), cy: y(pair[team]), r: 3, fill: 'currentColor' });
        const title = document.createElementNS(svg.namespaceURI, 'title');
        title.textContent = 'Intento ' + (i + 1) + ' · error ' + format(pair[team]);
        dot.append(title);
      });
      svg.setAttribute('aria-label', 'Equipo ' + teams[team] + ', intento ' + history.length +
        ', error medio ' + format(history.at(-1)[team]) + ', mejor ' + format(best));
    });
    select('history').hidden = false;
  }

  function startWorker(handler) {
    const code = ['matter', 'physics'].map(id => select(id).textContent).join('\n') +
      '\nself.onmessage = ' + handler.toString();
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    try {
      worker = new Worker(url);
      return true;
    } catch {
      status.textContent = 'El navegador no pudo iniciar la simulación.';
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function testTeams() {
    if (!learned || worker) return;
    cancelAnimationFrame(testAnimation);
    const goal = goalValue();
    const profiles = learned;
    testButton.disabled = true;
    const panel = select('evaluation');
    const rows = select('test-rows');
    const summary = select('test-summary');
    rows.replaceChildren();
    summary.textContent = 'Evaluando los cinco escenarios…';
    select('test-limit').textContent = limits;
    panel.hidden = false;
    panel.scrollIntoView({ block: 'nearest' });
    const totals = [0, 0];
    const wins = [0, 0];
    let ties = 0;
    let scenario = 0;
    function recordResult(errors) {
      errors.forEach((error, team) => { totals[team] += error; });
      const [a, b] = errors;
      let winner = 'Empate';
      if (a === b) ties++;
      else {
        const team = a < b ? 0 : 1;
        wins[team]++;
        winner = 'Equipo ' + teams[team];
      }
      const row = rows.insertRow();
      [TEST_ARENAS[scenario].name, format(a), format(b), winner].forEach(value => { row.insertCell().textContent = value; });
    }

    function playScenario() {
      const { name, seedOffset, obstacles } = TEST_ARENAS[scenario];
      const arenas = profiles.map(profile => createArena(profile, SEED ^ seedOffset, goal, obstacles));
      select('test-scenario').textContent = 'Escenario ' + (scenario + 1) + ' de ' + TEST_ARENAS.length + ' · ' + name;
      let tick = 0;
      let elapsedTicks = 0;
      let previousTime;
      function frame(now) {
        // Limit catch-up after an inactive tab so the viewer sees each scenario.
        elapsedTicks += Math.min(now - (previousTime ?? now), 100) * HZ * 2 / 1000;
        previousTime = now;
        const target = Math.min(STEPS, Math.floor(elapsedTicks));
        while (tick < target) {
          for (const arena of arenas) arena.step();
          tick++;
        }
        const scores = arenas.map(arena => arena.result());
        arenas.forEach((arena, team) => {
          draw(testCanvases[team], arena.frame(), goal, colors[team], obstacles);
          testHeights[team].textContent = 'Altura ' + format(scores[team].height);
        });
        if (tick < STEPS) {
          testAnimation = requestAnimationFrame(frame);
          return;
        }
        recordResult(scores.map(score => Math.abs(score.error)));
        scenario++;
        if (scenario < TEST_ARENAS.length) {
          testAnimation = requestAnimationFrame(playScenario);
          return;
        }
        testAnimation = 0;
        testButton.disabled = false;
        summary.textContent = 'Error medio en bloques: A ' + format(totals[0] / scenario) +
          ' · B ' + format(totals[1] / scenario) + '. Victorias: A ' + wins[0] +
          ' · B ' + wins[1] + '. Empates: ' + ties + '. ' + (totals[0] === totals[1] ? 'Ambos quedaron a la misma distancia media.' : 'En promedio, el equipo ' + teams[Number(totals[1] < totals[0])] + ' terminó más cerca de la meta.');
      }
      testAnimation = requestAnimationFrame(frame);
    }
    playScenario();
  }

  function startTraining() {
    invalidate();
    const goal = goalValue();
    if (!startWorker(({ data: { groups, goal, seed, rounds } }) => {
      const trainers = groups.map(indices => train(indices, goal, seed, rounds));
      for (let run = 0; run <= rounds; run += 1) {
        postMessage({ run, trials: trainers.map(trainer => trainer.next().value) });
      }
      const profiles = trainers.map(trainer => trainer.next().value.best);
      postMessage({ profiles, comparison: compareGoals(profiles, goal, seed) });
    })) return;
    updateControls();
    progress.hidden = false;
    progress.max = ROUNDS;
    progress.value = 0;
    status.textContent = 'Preparando el entrenamiento…';
    roundLabels.forEach(node => { node.textContent = 'Preparando intentos…'; });
    document.querySelector('.board').scrollIntoView();
    const groups = [[], []];
    ATTRIBUTES.forEach((_, index) => groups[selection.has(index) ? 0 : 1].push(index));
    const queue = [];
    let attempt;
    let startedAt;
    let profiles;
    let comparison;
    let previousValues;

    function finish() {
      cancelAnimationFrame(animation);
      animation = 0;
      worker.terminate();
      worker = null;
      progress.hidden = true;
      roundLabels.forEach(node => { node.textContent = COUNT + ' cuadrados'; });
      updateControls();
    }

    function showTraining(now) {
      animation = 0;
      if (!attempt) {
        attempt = queue.shift();
        if (!attempt) {
          if (!profiles) return;
          finish();
          learned = profiles;
          showComparison(comparison, goal);
          updateControls();
          play(learned);
          return;
        }
        startedAt = now;
        const label = attempt.run === 0 ? 'Valores iniciales' : 'Entrenamiento · ' + attempt.run + '/' + ROUNDS;
        status.textContent = label;
        roundLabels.forEach(node => { node.textContent = label; });
        const values = attempt.trials.map(trial => trial.values);
        showValues(values, label, previousValues);
        previousValues = values;
      }

      const ticks = (now - startedAt) * HZ * TRAINING_SPEED / 1000;
      attempt.trials.forEach(({ frames }, team) => {
        const index = ticks >= STEPS ? frames.length - 1 : Math.floor(ticks / TRACE_INTERVAL);
        const { squares, score } = frames[index];
        renderFrame(team, goal, squares, score);
      });
      if (ticks >= STEPS) {
        if (attempt.run > 0) plotAttempt(attempt.trials);
        progress.value = attempt.run;
        attempt = null;
      }
      animation = requestAnimationFrame(showTraining);
    }

    worker.onerror = () => {
      finish();
      showValues([BASE, BASE], 'Valores iniciales');
      status.textContent = 'El entrenamiento se interrumpió. Puedes volver a iniciarlo.';
    };
    worker.onmessage = ({ data }) => {
      if (data.profiles) {
        profiles = data.profiles;
        comparison = data.comparison;
      } else queue.push(data);
      if (!animation) animation = requestAnimationFrame(showTraining);
    };
    worker.postMessage({ groups, goal, seed: SEED, rounds: ROUNDS });
  }

  inputs.goal.addEventListener('input', () => { invalidate(); updateControls(); });
  testButton.addEventListener('click', testTeams);
  inputs.train.addEventListener('click', startTraining);
  inputs.replay.addEventListener('click', () => play(learned));
  inputs.baseline.addEventListener('click', () => play([BASE, BASE], true));
  updateControls();
  resetView();
})();
