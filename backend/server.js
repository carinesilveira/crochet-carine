const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));

// ── Banco de Dados ─────────────────────────────────────────────────────────
const db = new Database(path.join(__dirname, 'croche.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS produtos (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nome          TEXT    NOT NULL,
    categoria     TEXT    NOT NULL DEFAULT 'Outro',
    quantidade    INTEGER NOT NULL DEFAULT 0,
    preco         REAL    NOT NULL DEFAULT 0,
    custo         REAL    NOT NULL DEFAULT 0,
    tempo_horas   REAL    NOT NULL DEFAULT 0,
    observacoes   TEXT,
    criado_em     TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
    atualizado_em TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS materiais (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nome          TEXT    NOT NULL,
    cor           TEXT,
    marca         TEXT,
    quantidade    INTEGER NOT NULL DEFAULT 0,
    custo_unit    REAL    NOT NULL DEFAULT 0,
    estoque_min   INTEGER NOT NULL DEFAULT 2,
    criado_em     TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
    atualizado_em TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS financeiro (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo        TEXT    NOT NULL CHECK(tipo IN ('entrada','saida')),
    descricao   TEXT    NOT NULL,
    valor       REAL    NOT NULL,
    categoria   TEXT    NOT NULL DEFAULT 'outro',
    data        TEXT    NOT NULL,
    criado_em   TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS producao (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    produto_id  INTEGER NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
    data        TEXT    NOT NULL,
    horas       REAL    NOT NULL,
    quantidade  INTEGER NOT NULL DEFAULT 1,
    observacoes TEXT,
    criado_em   TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS calc_historico (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    nome         TEXT    NOT NULL,
    custo_mat    REAL    NOT NULL DEFAULT 0,
    tempo_horas  REAL    NOT NULL DEFAULT 0,
    valor_hora   REAL    NOT NULL DEFAULT 25,
    overhead_pct REAL    NOT NULL DEFAULT 15,
    margem_pct   REAL    NOT NULL DEFAULT 30,
    preco_final  REAL    NOT NULL DEFAULT 0,
    criado_em    TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  );
`);

const ok  = (res, data, status = 200) => res.status(status).json({ success: true, data });
const err = (res, msg, status = 400) => res.status(status).json({ success: false, error: msg });

// ── DASHBOARD ──────────────────────────────────────────────────────────────
app.get('/api/dashboard', (req, res) => {
  try {
    const total_pecas      = db.prepare('SELECT COALESCE(SUM(quantidade),0) as v FROM produtos').get().v;
    const valor_estoque    = db.prepare('SELECT COALESCE(SUM(quantidade * preco),0) as v FROM produtos').get().v;
    const total_entradas   = db.prepare("SELECT COALESCE(SUM(valor),0) as v FROM financeiro WHERE tipo='entrada'").get().v;
    const total_saidas     = db.prepare("SELECT COALESCE(SUM(valor),0) as v FROM financeiro WHERE tipo='saida'").get().v;
    const total_horas      = db.prepare('SELECT COALESCE(SUM(horas),0) as v FROM producao').get().v;
    const materiais_baixo  = db.prepare('SELECT COUNT(*) as v FROM materiais WHERE quantidade <= estoque_min').get().v;
    const produtos_estoque = db.prepare('SELECT nome, quantidade, preco FROM produtos ORDER BY quantidade DESC LIMIT 8').all();
    ok(res, { total_pecas, valor_estoque, total_entradas, total_saidas,
              saldo: total_entradas - total_saidas, total_horas, materiais_baixo, produtos_estoque });
  } catch (e) { err(res, e.message, 500); }
});

// ── PRODUTOS ───────────────────────────────────────────────────────────────
app.get('/api/produtos', (req, res) => {
  try { ok(res, db.prepare('SELECT * FROM produtos ORDER BY nome ASC').all()); }
  catch (e) { err(res, e.message, 500); }
});

app.post('/api/produtos', (req, res) => {
  try {
    const { nome, categoria='Outro', quantidade=0, preco=0, custo=0, tempo_horas=0, observacoes='' } = req.body;
    if (!nome) return err(res, 'Nome é obrigatório');
    const r = db.prepare(`INSERT INTO produtos (nome,categoria,quantidade,preco,custo,tempo_horas,observacoes)
      VALUES (?,?,?,?,?,?,?)`).run(nome, categoria, quantidade, preco, custo, tempo_horas, observacoes);
    ok(res, db.prepare('SELECT * FROM produtos WHERE id=?').get(r.lastInsertRowid), 201);
  } catch (e) { err(res, e.message, 500); }
});

app.put('/api/produtos/:id', (req, res) => {
  try {
    const ex = db.prepare('SELECT * FROM produtos WHERE id=?').get(req.params.id);
    if (!ex) return err(res, 'Não encontrado', 404);
    const { nome, categoria, quantidade, preco, custo, tempo_horas, observacoes } = req.body;
    db.prepare(`UPDATE produtos SET nome=?,categoria=?,quantidade=?,preco=?,custo=?,tempo_horas=?,observacoes=?,
      atualizado_em=datetime('now','localtime') WHERE id=?`)
      .run(nome??ex.nome, categoria??ex.categoria, quantidade??ex.quantidade,
           preco??ex.preco, custo??ex.custo, tempo_horas??ex.tempo_horas, observacoes??ex.observacoes, req.params.id);
    ok(res, db.prepare('SELECT * FROM produtos WHERE id=?').get(req.params.id));
  } catch (e) { err(res, e.message, 500); }
});

app.patch('/api/produtos/:id/estoque', (req, res) => {
  try {
    const { delta } = req.body;
    const p = db.prepare('SELECT * FROM produtos WHERE id=?').get(req.params.id);
    if (!p) return err(res, 'Não encontrado', 404);
    const nova = Math.max(0, p.quantidade + (delta || 0));
    db.prepare("UPDATE produtos SET quantidade=?,atualizado_em=datetime('now','localtime') WHERE id=?").run(nova, req.params.id);
    ok(res, { id: +req.params.id, quantidade: nova });
  } catch (e) { err(res, e.message, 500); }
});

app.delete('/api/produtos/:id', (req, res) => {
  try {
    const r = db.prepare('DELETE FROM produtos WHERE id=?').run(req.params.id);
    if (!r.changes) return err(res, 'Não encontrado', 404);
    ok(res, { deleted: true });
  } catch (e) { err(res, e.message, 500); }
});

// ── MATERIAIS ──────────────────────────────────────────────────────────────
app.get('/api/materiais', (req, res) => {
  try { ok(res, db.prepare('SELECT * FROM materiais ORDER BY nome ASC').all()); }
  catch (e) { err(res, e.message, 500); }
});

app.post('/api/materiais', (req, res) => {
  try {
    const { nome, cor='', marca='', quantidade=0, custo_unit=0, estoque_min=2 } = req.body;
    if (!nome) return err(res, 'Nome é obrigatório');
    const r = db.prepare('INSERT INTO materiais (nome,cor,marca,quantidade,custo_unit,estoque_min) VALUES (?,?,?,?,?,?)')
      .run(nome, cor, marca, quantidade, custo_unit, estoque_min);
    ok(res, db.prepare('SELECT * FROM materiais WHERE id=?').get(r.lastInsertRowid), 201);
  } catch (e) { err(res, e.message, 500); }
});

app.put('/api/materiais/:id', (req, res) => {
  try {
    const ex = db.prepare('SELECT * FROM materiais WHERE id=?').get(req.params.id);
    if (!ex) return err(res, 'Não encontrado', 404);
    const { nome, cor, marca, quantidade, custo_unit, estoque_min } = req.body;
    db.prepare(`UPDATE materiais SET nome=?,cor=?,marca=?,quantidade=?,custo_unit=?,estoque_min=?,
      atualizado_em=datetime('now','localtime') WHERE id=?`)
      .run(nome??ex.nome, cor??ex.cor, marca??ex.marca, quantidade??ex.quantidade,
           custo_unit??ex.custo_unit, estoque_min??ex.estoque_min, req.params.id);
    ok(res, db.prepare('SELECT * FROM materiais WHERE id=?').get(req.params.id));
  } catch (e) { err(res, e.message, 500); }
});

app.patch('/api/materiais/:id/estoque', (req, res) => {
  try {
    const { quantidade } = req.body;
    if (quantidade === undefined) return err(res, 'quantidade é obrigatório');
    const r = db.prepare("UPDATE materiais SET quantidade=?,atualizado_em=datetime('now','localtime') WHERE id=?")
      .run(Math.max(0, quantidade), req.params.id);
    if (!r.changes) return err(res, 'Não encontrado', 404);
    ok(res, { id: +req.params.id, quantidade: Math.max(0, quantidade) });
  } catch (e) { err(res, e.message, 500); }
});

app.delete('/api/materiais/:id', (req, res) => {
  try {
    const r = db.prepare('DELETE FROM materiais WHERE id=?').run(req.params.id);
    if (!r.changes) return err(res, 'Não encontrado', 404);
    ok(res, { deleted: true });
  } catch (e) { err(res, e.message, 500); }
});

// ── FINANCEIRO ─────────────────────────────────────────────────────────────
app.get('/api/financeiro', (req, res) => {
  try {
    const { tipo, categoria, inicio, fim } = req.query;
    let sql = 'SELECT * FROM financeiro WHERE 1=1', params = [];
    if (tipo)      { sql += ' AND tipo=?';       params.push(tipo); }
    if (categoria) { sql += ' AND categoria=?';  params.push(categoria); }
    if (inicio)    { sql += ' AND data>=?';      params.push(inicio); }
    if (fim)       { sql += ' AND data<=?';      params.push(fim); }
    sql += ' ORDER BY data DESC, id DESC';
    ok(res, db.prepare(sql).all(...params));
  } catch (e) { err(res, e.message, 500); }
});

app.get('/api/financeiro/resumo', (req, res) => {
  try {
    const { ano, mes } = req.query;
    let filtro = '', params = [];
    if (ano && mes) { filtro = 'AND data LIKE ?'; params.push(`${ano}-${String(mes).padStart(2,'0')}-%`); }
    else if (ano)   { filtro = 'AND data LIKE ?'; params.push(`${ano}-%`); }
    const ent  = db.prepare(`SELECT COALESCE(SUM(valor),0) as t FROM financeiro WHERE tipo='entrada' ${filtro}`).get(...params).t;
    const sai  = db.prepare(`SELECT COALESCE(SUM(valor),0) as t FROM financeiro WHERE tipo='saida'   ${filtro}`).get(...params).t;
    const cats = db.prepare(`SELECT categoria, tipo, COALESCE(SUM(valor),0) as total, COUNT(*) as qtd
      FROM financeiro WHERE 1=1 ${filtro} GROUP BY categoria, tipo ORDER BY total DESC`).all(...params);
    ok(res, { entradas: ent, saidas: sai, saldo: ent - sai, por_categoria: cats });
  } catch (e) { err(res, e.message, 500); }
});

app.post('/api/financeiro', (req, res) => {
  try {
    const { tipo, descricao, valor, categoria='outro', data } = req.body;
    if (!tipo||!descricao||!valor||!data) return err(res, 'tipo, descricao, valor e data são obrigatórios');
    if (!['entrada','saida'].includes(tipo)) return err(res, 'tipo deve ser "entrada" ou "saida"');
    const r = db.prepare('INSERT INTO financeiro (tipo,descricao,valor,categoria,data) VALUES (?,?,?,?,?)')
      .run(tipo, descricao, valor, categoria, data);
    ok(res, db.prepare('SELECT * FROM financeiro WHERE id=?').get(r.lastInsertRowid), 201);
  } catch (e) { err(res, e.message, 500); }
});

app.delete('/api/financeiro/:id', (req, res) => {
  try {
    const r = db.prepare('DELETE FROM financeiro WHERE id=?').run(req.params.id);
    if (!r.changes) return err(res, 'Não encontrado', 404);
    ok(res, { deleted: true });
  } catch (e) { err(res, e.message, 500); }
});

// ── PRODUÇÃO ───────────────────────────────────────────────────────────────
app.get('/api/producao', (req, res) => {
  try {
    ok(res, db.prepare(`SELECT p.*, pr.nome as produto_nome FROM producao p
      LEFT JOIN produtos pr ON pr.id = p.produto_id ORDER BY p.data DESC, p.id DESC`).all());
  } catch (e) { err(res, e.message, 500); }
});

app.get('/api/producao/stats', (req, res) => {
  try {
    const th = db.prepare('SELECT COALESCE(SUM(horas),0) as v FROM producao').get().v;
    const tp = db.prepare('SELECT COALESCE(SUM(quantidade),0) as v FROM producao').get().v;
    const ts = db.prepare('SELECT COUNT(*) as v FROM producao').get().v;
    const pp = db.prepare(`SELECT pr.nome, SUM(p.horas) as horas, SUM(p.quantidade) as pecas
      FROM producao p JOIN produtos pr ON pr.id = p.produto_id
      GROUP BY p.produto_id ORDER BY pecas DESC LIMIT 10`).all();
    ok(res, { total_horas: th, total_pecas: tp, total_sessoes: ts,
              media_horas: tp > 0 ? th/tp : 0, por_produto: pp });
  } catch (e) { err(res, e.message, 500); }
});

app.post('/api/producao', (req, res) => {
  try {
    const { produto_id, data, horas, quantidade=1, observacoes='' } = req.body;
    if (!produto_id||!data||!horas) return err(res, 'produto_id, data e horas são obrigatórios');
    if (!db.prepare('SELECT id FROM produtos WHERE id=?').get(produto_id)) return err(res, 'Produto não encontrado', 404);
    const id = db.transaction(() => {
      const r = db.prepare('INSERT INTO producao (produto_id,data,horas,quantidade,observacoes) VALUES (?,?,?,?,?)')
        .run(produto_id, data, horas, quantidade, observacoes);
      db.prepare("UPDATE produtos SET quantidade=quantidade+?,atualizado_em=datetime('now','localtime') WHERE id=?")
        .run(quantidade, produto_id);
      return r.lastInsertRowid;
    })();
    ok(res, db.prepare(`SELECT p.*, pr.nome as produto_nome FROM producao p
      LEFT JOIN produtos pr ON pr.id = p.produto_id WHERE p.id=?`).get(id), 201);
  } catch (e) { err(res, e.message, 500); }
});

app.delete('/api/producao/:id', (req, res) => {
  try {
    const s = db.prepare('SELECT * FROM producao WHERE id=?').get(req.params.id);
    if (!s) return err(res, 'Não encontrado', 404);
    db.transaction(() => {
      db.prepare("UPDATE produtos SET quantidade=MAX(0,quantidade-?),atualizado_em=datetime('now','localtime') WHERE id=?")
        .run(s.quantidade, s.produto_id);
      db.prepare('DELETE FROM producao WHERE id=?').run(req.params.id);
    })();
    ok(res, { deleted: true });
  } catch (e) { err(res, e.message, 500); }
});

// ── CALCULADORA ────────────────────────────────────────────────────────────
app.get('/api/calculos', (req, res) => {
  try { ok(res, db.prepare('SELECT * FROM calc_historico ORDER BY id DESC LIMIT 50').all()); }
  catch (e) { err(res, e.message, 500); }
});

app.post('/api/calculos', (req, res) => {
  try {
    const { nome, custo_mat=0, tempo_horas=0, valor_hora=25, overhead_pct=15, margem_pct=30, preco_final } = req.body;
    if (!nome||preco_final===undefined) return err(res, 'nome e preco_final são obrigatórios');
    const r = db.prepare(`INSERT INTO calc_historico (nome,custo_mat,tempo_horas,valor_hora,overhead_pct,margem_pct,preco_final)
      VALUES (?,?,?,?,?,?,?)`).run(nome, custo_mat, tempo_horas, valor_hora, overhead_pct, margem_pct, preco_final);
    ok(res, db.prepare('SELECT * FROM calc_historico WHERE id=?').get(r.lastInsertRowid), 201);
  } catch (e) { err(res, e.message, 500); }
});

app.delete('/api/calculos/:id', (req, res) => {
  try {
    const r = db.prepare('DELETE FROM calc_historico WHERE id=?').run(req.params.id);
    if (!r.changes) return err(res, 'Não encontrado', 404);
    ok(res, { deleted: true });
  } catch (e) { err(res, e.message, 500); }
});

// ── Fallback SPA ───────────────────────────────────────────────────────────
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, '../frontend/index.html')));

app.listen(PORT, () => {
  console.log(`\n🧶  API rodando em http://localhost:${PORT}`);
  console.log(`📦  Banco: croche.db\n`);
});