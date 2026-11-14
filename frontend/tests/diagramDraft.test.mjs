import test from 'node:test';
import assert from 'node:assert/strict';
import { draftGraph, bpmnFromGraph, emptyBpmn, graphIssues, parseGraph } from '../../.runtime/frontend-tests/src/ssp/diagramDraft.js';

test('description generates a connected process with explicit branches and escaped BPMN names', () => {
  const graph = draftGraph('Принять заказ\nЕсли товар есть | Да: Отгрузить <товар> | Нет: Заказать & проверить\nЗакрыть заказ', 'flowchart');
  const decision = graph.nodes.find(n => n.data.label === 'товар есть');
  const outgoing = graph.edges.filter(e => e.source === decision.id);
  assert.deepEqual(outgoing.map(e => e.label).sort(), ['Да', 'Нет']);
  const xml = bpmnFromGraph(graph, 'Заказ "А"');
  assert.ok(xml.includes('exclusiveGateway'));
  assert.ok(xml.includes('Отгрузить &lt;товар&gt;'));
  assert.ok(xml.includes('Заказать &amp; проверить'));
  assert.ok(xml.includes('BPMNDiagram'));
  assert.ok(xml.includes('Заказ &quot;А&quot;'));
  const ids = Array.from(xml.matchAll(/ id="([^"]+)"/g), m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('cross functional draft preserves roles and creates separate lanes', () => {
  const graph = draftGraph('[Продажи] Принять заказ\n[Склад] Собрать заказ', 'crossfunctional');
  assert.deepEqual(graph.lanes, ['Продажи', 'Склад']);
  assert.notEqual(graph.nodes.find(n => n.data.label === 'Принять заказ').position.y,
    graph.nodes.find(n => n.data.label === 'Собрать заказ').position.y);
});

test('EPC generator alternates events and functions and checks invalid alternation', () => {
  const graph = draftGraph('Принять заказ\nОтгрузить заказ', 'epc');
  assert.deepEqual(graph.nodes.map(n=>n.data.kind), ['event','function','event','function','event']);
  assert.deepEqual(graphIssues(graph, 'epc'), []);
  graph.nodes[1].data.kind='event';
  assert.equal(graphIssues(graph, 'epc').length, 1);
});

test('IDEF0 draft uses typed function flows and never inserts start or end symbols', () => {
  const graph = draftGraph('Обработать заявку\nВыполнить заказ', 'idef0');
  assert.ok(graph.nodes.every(n=>n.data.kind==='function'));
  assert.ok(graph.edges.every(e=>e.data.relation==='input'));
});

test('empty input and oversized drafts fail explicitly without truncation', () => {
  assert.throws(()=>draftGraph('  ', 'flowchart'));
  assert.throws(()=>draftGraph(Array.from({length:61},(_,i)=>`Шаг ${i}`).join('\n'), 'flowchart'));
  const xml=emptyBpmn('Процесс');
  assert.ok(xml.includes('startEvent'));
  assert.ok(!xml.includes('<bpmn:task'));
});

test('BPMN lanes contain their assigned nodes and generation leaves the draft unchanged', () => {
  const graph=draftGraph('[Продажи] Принять заказ\n[Склад] Если товар есть | Да: Собрать заказ | Нет: Заказать товар', 'flowchart');
  const before=JSON.stringify(graph);
  const xml=bpmnFromGraph(graph,'Заказ');
  assert.equal(JSON.stringify(graph),before);
  assert.ok(xml.includes('laneSet'));
  for (const n of graph.nodes) {
    const lane=Math.max(0,graph.lanes.indexOf(n.data.lane||graph.lanes[0]));
    const pattern=new RegExp(`bpmnElement="${n.id}"><dc:Bounds x="[^"]+" y="([^"]+)" width="[^"]+" height="([^"]+)"`);
    const match=xml.match(pattern);
    assert.ok(match);
    const y=Number(match[1]),h=Number(match[2]);
    assert.ok(y>=40+lane*260, `node ${n.id} starts inside its lane`);
    assert.ok(y+h<=40+(lane+1)*260, `node ${n.id} ends inside its lane`);
  }
});


test('import validates graph references and discards rendering instructions', () => {
  const raw={nodes:[{id:'n',type:'unknown',position:{x:1,y:2},data:{kind:'activity',label:'Заказ'},style:{backgroundImage:'url(https://example.invalid)'}}],edges:[]};
  const graph=parseGraph(JSON.stringify(raw),'flowchart');
  assert.equal(graph.nodes[0].type,'studio');
  assert.equal(graph.nodes[0].style,undefined);
  raw.edges.push({id:'e',source:'n',target:'missing'});
  assert.throws(()=>parseGraph(JSON.stringify(raw),'flowchart'));
});
import { arrangeGraph } from '../../.runtime/frontend-tests/src/ssp/diagramDraft.js';
test('layout preserves nodes and connections including cycles and branches',()=>{
  const graph=draftGraph('Первый шаг\nЕсли готово | Да: Завершить | Нет: Уточнить','flowchart');
  graph.edges.push({id:'return',source:graph.nodes.at(-1).id,target:graph.nodes[1].id});
  const arranged=arrangeGraph(graph);
  assert.deepEqual(arranged.edges,graph.edges);
  assert.deepEqual(arranged.nodes.map(n=>n.id),graph.nodes.map(n=>n.id));
  assert.ok(arranged.nodes.every(n=>Number.isFinite(n.position.x)&&Number.isFinite(n.position.y)));
  assert.equal(new Set(arranged.nodes.map(n=>`${n.position.x}:${n.position.y}`)).size,graph.nodes.length);
});
