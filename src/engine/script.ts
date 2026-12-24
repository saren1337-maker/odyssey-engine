/* OdysseyScript — an original, small C-like scripting language modelled on NWScript.
   Supports int/float/string/object/location values, functions, if/else, while, for,
   return, break, continue, assignments (+= etc.), ++/--, logical and arithmetic expressions.
   It is interpreted safely (no eval) with a step budget. */

export type ScriptValue = number | string | boolean | null | LocationValue | undefined;
export interface LocationValue { __location: true; x: number; y: number; facing: number; }

export type NativeFn = (args: ScriptValue[], ctx: ScriptContext) => ScriptValue | void;
export type BuiltinTable = Record<string, NativeFn | ScriptValue>;
export interface ScriptContext {
  self: string;
  eventObject: string;
  eventType: string;
  args: ScriptValue[];
}

export interface ScriptErrorInfo { message: string; line: number; col: number; }

export class ScriptError extends Error {
  line: number;
  col: number;
  constructor(message: string, line = 0, col = 0) {
    super(message);
    this.name = 'ScriptError';
    this.line = line;
    this.col = col;
  }
}

/* ------------------------------- Lexer ------------------------------- */
type TokKind = 'num' | 'str' | 'ident' | 'op' | 'eof';
interface Token { kind: TokKind; value: string; line: number; col: number; }

const OPS = ['==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '++', '--',
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '(', ')', '{', '}', ';', ','];

function lex(src: string): Token[] {
  const toks: Token[] = [];
  let i = 0, line = 1, col = 1;
  const n = src.length;
  const adv = (count = 1) => { for (let k = 0; k < count; k++) { if (src[i] === '\n') { line++; col = 1; } else col++; i++; } };
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { adv(); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') adv(); continue; }
    if (c === '/' && src[i + 1] === '*') {
      const sl = line, sc = col; adv(2);
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) adv();
      if (i >= n) throw new ScriptError('Unterminated block comment', sl, sc);
      adv(2); continue;
    }
    const l = line, cc = col;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i; while (j < n && /[0-9.]/.test(src[j])) j++;
      const raw = src.slice(i, j);
      if ((raw.match(/\./g) || []).length > 1) throw new ScriptError(`Bad number "${raw}"`, l, cc);
      toks.push({ kind: 'num', value: raw, line: l, col: cc });
      adv(j - i); continue;
    }
    if (c === '"') {
      adv();
      let s = '';
      let closed = false;
      while (i < n) {
        const ch = src[i];
        if (ch === '"') { adv(); closed = true; break; }
        if (ch === '\n') throw new ScriptError('Unterminated string literal', l, cc);
        if (ch === '\\') {
          adv();
          const e = src[i];
          if (e === 'n') s += '\n'; else if (e === 't') s += '\t'; else if (e === '"') s += '"';
          else if (e === '\\') s += '\\'; else s += e ?? '';
          adv();
        } else { s += ch; adv(); }
      }
      if (!closed) throw new ScriptError('Unterminated string literal', l, cc);
      toks.push({ kind: 'str', value: s, line: l, col: cc }); continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i; while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      toks.push({ kind: 'ident', value: src.slice(i, j), line: l, col: cc });
      adv(j - i); continue;
    }
    const op = OPS.find(o => src.startsWith(o, i));
    if (op) {
      // Do not accidentally split "a+++" etc. Basic longest match is fine.
      toks.push({ kind: 'op', value: op, line: l, col: cc });
      adv(op.length); continue;
    }
    throw new ScriptError(`Unexpected character "${c}"`, l, cc);
  }
  toks.push({ kind: 'eof', value: '', line, col });
  return toks;
}

/* ------------------------------- AST ------------------------------- */
export type Expr =
  | { type: 'lit'; value: number | string | boolean; line: number; col: number }
  | { type: 'ident'; name: string; line: number; col: number }
  | { type: 'unary'; op: string; arg: Expr; line: number; col: number }
  | { type: 'binary'; op: string; left: Expr; right: Expr; line: number; col: number }
  | { type: 'call'; name: string; args: Expr[]; line: number; col: number };

export type Stmt =
  | { type: 'block'; body: Stmt[]; line: number; col: number }
  | { type: 'vardecl'; declType: string; name: string; init: Expr | null; line: number; col: number }
  | { type: 'assign'; name: string; op: string; value: Expr; line: number; col: number }
  | { type: 'incdec'; name: string; op: string; line: number; col: number }
  | { type: 'expr'; expr: Expr; line: number; col: number }
  | { type: 'if'; cond: Expr; then: Stmt; else: Stmt | null; line: number; col: number }
  | { type: 'while'; cond: Expr; body: Stmt; line: number; col: number }
  | { type: 'for'; init: Stmt | null; cond: Expr | null; update: Stmt | null; body: Stmt; line: number; col: number }
  | { type: 'return'; value: Expr | null; line: number; col: number }
  | { type: 'break'; line: number; col: number }
  | { type: 'continue'; line: number; col: number };

export interface FuncDecl { name: string; returnType: string; params: { type: string; name: string }[]; body: Stmt; line: number; col: number; }
export interface Program { funcs: Record<string, FuncDecl>; order: string[]; }

const TYPE_WORDS = new Set(['int', 'float', 'string', 'object', 'location', 'vector', 'void', 'bool']);

/* ------------------------------- Parser ------------------------------- */
class Parser {
  toks: Token[]; pos = 0;
  constructor(toks: Token[]) { this.toks = toks; }
  peek(o = 0): Token { return this.toks[Math.min(this.pos + o, this.toks.length - 1)]; }
  next(): Token { return this.toks[this.pos++]; }
  at(value: string, o = 0): boolean { const t = this.peek(o); return (t.kind === 'op' || t.kind === 'ident') && t.value === value; }
  eat(value: string): boolean { if (this.at(value)) { this.pos++; return true; } return false; }
  expect(value: string): Token {
    const t = this.peek();
    if (!this.at(value)) throw new ScriptError(`Expected "${value}" but found ${t.kind === 'eof' ? 'end of file' : `"${t.value}"`}`, t.line, t.col);
    return this.next();
  }
  expectIdent(): Token {
    const t = this.peek();
    if (t.kind !== 'ident') throw new ScriptError(`Expected a name but found "${t.value || 'end of file'}"`, t.line, t.col);
    return this.next();
  }
  parseProgram(): Program {
    const funcs: Record<string, FuncDecl> = {}; const order: string[] = [];
    while (this.peek().kind !== 'eof') {
      const t = this.peek();
      if (t.kind !== 'ident' || !TYPE_WORDS.has(t.value)) {
        throw new ScriptError(`Expected a function declaration (starting with void, int, string...) but found "${t.value || 'end of file'}"`, t.line, t.col);
      }
      const returnType = this.next().value;
      const nameTok = this.expectIdent();
      this.expect('(');
      const params: { type: string; name: string }[] = [];
      if (!this.at(')')) {
        do {
          const pt = this.peek();
          if (pt.kind !== 'ident' || !TYPE_WORDS.has(pt.value)) throw new ScriptError(`Expected a parameter type near "${pt.value}" (default parameter values are not supported yet)`, pt.line, pt.col);
          const ptype = this.next().value;
          const pname = this.expectIdent().value;
          params.push({ type: ptype, name: pname });
        } while (this.eat(','));
      }
      this.expect(')');
      if (this.at(';')) { this.next(); continue; } // prototype
      const body = this.parseBlock();
      if (funcs[nameTok.value]) throw new ScriptError(`Function "${nameTok.value}" is already defined`, nameTok.line, nameTok.col);
      funcs[nameTok.value] = { name: nameTok.value, returnType, params, body, line: nameTok.line, col: nameTok.col };
      order.push(nameTok.value);
    }
    return { funcs, order };
  }
  parseBlock(): Stmt {
    const open = this.expect('{');
    const body: Stmt[] = [];
    while (!this.at('}')) {
      if (this.peek().kind === 'eof') throw new ScriptError('Expected "}" to close this block', open.line, open.col);
      body.push(this.parseStmt());
    }
    this.expect('}');
    return { type: 'block', body, line: open.line, col: open.col };
  }
  isDeclStart(): boolean {
    const a = this.peek(), b = this.peek(1);
    return a.kind === 'ident' && TYPE_WORDS.has(a.value) && a.value !== 'void' && b.kind === 'ident';
  }
  parseVarDecl(): Stmt {
    const t = this.expectIdent();
    if (t.value === 'void') throw new ScriptError('Variables cannot have type void', t.line, t.col);
    const name = this.expectIdent();
    let init: Expr | null = null;
    if (this.eat('=')) init = this.parseExpr();
    this.expect(';');
    return { type: 'vardecl', declType: t.value, name: name.value, init, line: t.line, col: t.col };
  }
  parseStmt(): Stmt {
    const t = this.peek();
    if (this.at('{')) return this.parseBlock();
    if (this.at(';')) { this.next(); return { type: 'block', body: [], line: t.line, col: t.col }; }
    if (t.kind === 'ident') {
      if (t.value === 'if') return this.parseIf();
      if (t.value === 'while') return this.parseWhile();
      if (t.value === 'for') return this.parseFor();
      if (t.value === 'return') {
        this.next();
        let value: Expr | null = null;
        if (!this.at(';')) value = this.parseExpr();
        this.expect(';');
        return { type: 'return', value, line: t.line, col: t.col };
      }
      if (t.value === 'break') { this.next(); this.expect(';'); return { type: 'break', line: t.line, col: t.col }; }
      if (t.value === 'continue') { this.next(); this.expect(';'); return { type: 'continue', line: t.line, col: t.col }; }
      if (this.isDeclStart()) return this.parseVarDecl();
      // assignment / incdec / expression
      const a = this.peek(), b = this.peek(1), c = this.peek(2);
      if (a.kind === 'ident' && b.kind === 'op' && ['=', '+=', '-=', '*=', '/=', '%='].includes(b.value) && !(a.value === 'true' || a.value === 'false')) {
        const name = this.next().value; const op = this.next().value;
        const value = this.parseExpr(); this.expect(';');
        return { type: 'assign', name, op, value, line: a.line, col: a.col };
      }
      if (a.kind === 'ident' && b.kind === 'op' && (b.value === '++' || b.value === '--') && (c.value === ';')) {
        this.next(); const op = this.next().value; this.expect(';');
        return { type: 'incdec', name: a.value, op, line: a.line, col: a.col };
      }
    }
    const expr = this.parseExpr();
    this.expect(';');
    return { type: 'expr', expr, line: t.line, col: t.col };
  }
  parseIf(): Stmt {
    const t = this.next();
    this.expect('('); const cond = this.parseExpr(); this.expect(')');
    const then = this.parseStmt();
    let els: Stmt | null = null;
    if (this.eat('else')) els = this.parseStmt();
    return { type: 'if', cond, then, else: els, line: t.line, col: t.col };
  }
  parseWhile(): Stmt {
    const t = this.next();
    this.expect('('); const cond = this.parseExpr(); this.expect(')');
    const body = this.parseStmt();
    return { type: 'while', cond, body, line: t.line, col: t.col };
  }
  parseFor(): Stmt {
    const t = this.next();
    this.expect('(');
    let init: Stmt | null = null, cond: Expr | null = null, update: Stmt | null = null;
    if (!this.at(';')) {
      if (this.isDeclStart()) init = this.parseVarDecl();
      else {
        const a = this.peek(), b = this.peek(1);
        if (a.kind === 'ident' && b.kind === 'op' && ['=', '+=', '-=', '*=', '/=', '%='].includes(b.value)) {
          const name = this.next().value; const op = this.next().value; const value = this.parseExpr(); this.expect(';');
          init = { type: 'assign', name, op, value, line: a.line, col: a.col };
        } else if (a.kind === 'ident' && b.kind === 'op' && (b.value === '++' || b.value === '--')) {
          this.next(); const op = this.next().value; this.expect(';');
          init = { type: 'incdec', name: a.value, op, line: a.line, col: a.col };
        } else {
          const e = this.parseExpr(); this.expect(';'); init = { type: 'expr', expr: e, line: a.line, col: a.col };
        }
      }
    } else this.next();
    if (!this.at(';')) cond = this.parseExpr();
    this.expect(';');
    if (!this.at(')')) {
      const a = this.peek(), b = this.peek(1);
      if (a.kind === 'ident' && b.kind === 'op' && ['=', '+=', '-=', '*=', '/=', '%='].includes(b.value)) {
        const name = this.next().value; const op = this.next().value; const value = this.parseExpr();
        update = { type: 'assign', name, op, value, line: a.line, col: a.col };
      } else if (a.kind === 'ident' && b.kind === 'op' && (b.value === '++' || b.value === '--')) {
        this.next(); const op = this.next().value;
        update = { type: 'incdec', name: a.value, op, line: a.line, col: a.col };
      } else {
        const e = this.parseExpr(); update = { type: 'expr', expr: e, line: a.line, col: a.col };
      }
    }
    this.expect(')');
    const body = this.parseStmt();
    return { type: 'for', init, cond, update, body, line: t.line, col: t.col };
  }
  parseExpr(): Expr { return this.parseOr(); }
  parseOr(): Expr {
    let left = this.parseAnd();
    while (this.at('||')) { const t = this.next(); const right = this.parseAnd(); left = { type: 'binary', op: t.value, left, right, line: t.line, col: t.col }; }
    return left;
  }
  parseAnd(): Expr {
    let left = this.parseEquality();
    while (this.at('&&')) { const t = this.next(); const right = this.parseEquality(); left = { type: 'binary', op: t.value, left, right, line: t.line, col: t.col }; }
    return left;
  }
  parseEquality(): Expr {
    let left = this.parseCompare();
    while (this.at('==') || this.at('!=')) { const t = this.next(); const right = this.parseCompare(); left = { type: 'binary', op: t.value, left, right, line: t.line, col: t.col }; }
    return left;
  }
  parseCompare(): Expr {
    let left = this.parseAdd();
    while (this.at('<') || this.at('<=') || this.at('>') || this.at('>=')) { const t = this.next(); const right = this.parseAdd(); left = { type: 'binary', op: t.value, left, right, line: t.line, col: t.col }; }
    return left;
  }
  parseAdd(): Expr {
    let left = this.parseMul();
    while (this.at('+') || this.at('-')) { const t = this.next(); const right = this.parseMul(); left = { type: 'binary', op: t.value, left, right, line: t.line, col: t.col }; }
    return left;
  }
  parseMul(): Expr {
    let left = this.parseUnary();
    while (this.at('*') || this.at('/') || this.at('%')) { const t = this.next(); const right = this.parseUnary(); left = { type: 'binary', op: t.value, left, right, line: t.line, col: t.col }; }
    return left;
  }
  parseUnary(): Expr {
    if (this.at('!') || this.at('-') || this.at('+')) {
      const t = this.next(); const arg = this.parseUnary();
      return { type: 'unary', op: t.value, arg, line: t.line, col: t.col };
    }
    return this.parsePrimary();
  }
  parsePrimary(): Expr {
    const t = this.peek();
    if (t.kind === 'num') { this.next(); return { type: 'lit', value: parseFloat(t.value), line: t.line, col: t.col }; }
    if (t.kind === 'str') { this.next(); return { type: 'lit', value: t.value, line: t.line, col: t.col }; }
    if (t.kind === 'ident') {
      if (t.value === 'true' || t.value === 'false') { this.next(); return { type: 'lit', value: t.value === 'true', line: t.line, col: t.col }; }
      this.next();
      if (this.at('(')) {
        this.next();
        const args: Expr[] = [];
        if (!this.at(')')) {
          do { args.push(this.parseExpr()); } while (this.eat(','));
        }
        this.expect(')');
        return { type: 'call', name: t.value, args, line: t.line, col: t.col };
      }
      return { type: 'ident', name: t.value, line: t.line, col: t.col };
    }
    if (this.at('(')) {
      this.next(); const e = this.parseExpr(); this.expect(')'); return e;
    }
    throw new ScriptError(`Unexpected ${t.kind === 'eof' ? 'end of file' : `"${t.value}"`} in expression`, t.line, t.col);
  }
}

export function parseScript(source: string): Program {
  const toks = lex(source);
  return new Parser(toks).parseProgram();
}

/* ------------------------------- Interpreter ------------------------------- */
class Env {
  vars = new Map<string, ScriptValue>();
  parent: Env | null;
  constructor(parent: Env | null = null) { this.parent = parent; }
  has(name: string): boolean { return this.vars.has(name) || (!!this.parent && this.parent.has(name)); }
  get(name: string): ScriptValue {
    if (this.vars.has(name)) return this.vars.get(name);
    if (this.parent) return this.parent.get(name);
    return undefined;
  }
  set(name: string, value: ScriptValue): void {
    if (this.vars.has(name)) { this.vars.set(name, value); return; }
    if (this.parent && this.parent.has(name)) { this.parent.set(name, value); return; }
    throw new Error(`Variable "${name}" is not defined`);
  }
  declare(name: string, value: ScriptValue): void {
    if (this.vars.has(name)) throw new Error(`Variable "${name}" is already declared in this scope`);
    this.vars.set(name, value);
  }
}

type Signal = { kind: 'normal' } | { kind: 'return'; value: ScriptValue } | { kind: 'break' } | { kind: 'continue' };
const NORMAL: Signal = { kind: 'normal' };

export function isTruthy(v: ScriptValue): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  if (typeof v === 'string') return v.length > 0 && v !== '@invalid';
  return !!v;
}

function valueToString(v: ScriptValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'object' && (v as LocationValue).__location) {
    const l = v as LocationValue; return `(${l.x}, ${l.y})`;
  }
  return String(v);
}

function typeName(v: ScriptValue): string {
  if (v === null || v === undefined) return 'nothing';
  if (typeof v === 'object') return 'location';
  return typeof v;
}

export interface RunResult { value: ScriptValue; output: string[]; steps: number; }

export function runScriptProgram(
  program: Program, entry: string, builtins: BuiltinTable, globals: Record<string, ScriptValue>,
  ctx: ScriptContext, options: { maxSteps?: number; maxDepth?: number; output?: string[] } = {},
): RunResult {
  const maxSteps = options.maxSteps ?? 60000;
  const maxDepth = options.maxDepth ?? 48;
  const output = options.output ?? [];
  let steps = 0;
  const globalEnv = new Env(null);
  for (const [k, v] of Object.entries(globals)) globalEnv.declare(k, v);

  const tick = (line: number, col: number) => {
    if (++steps > maxSteps) throw new ScriptError('Script stopped: step limit reached (possible infinite loop)', line, col);
  };

  function evalExpr(e: Expr, env: Env): ScriptValue {
    tick(e.line, e.col);
    switch (e.type) {
      case 'lit': return e.value;
      case 'ident': {
        if (env.has(e.name)) return env.get(e.name);
        // Constants such as OBJECT_SELF and OBJECT_INVALID are exposed by the host as plain values.
        const c = builtins[e.name];
        if (c !== undefined && typeof c !== 'function') return c;
        throw new ScriptError(`Unknown name "${e.name}"`, e.line, e.col);
      }
      case 'unary': {
        const v = evalExpr(e.arg, env);
        if (e.op === '!') return !isTruthy(v);
        if (e.op === '-') return -Number(v);
        return Number(v);
      }
      case 'binary': {
        if (e.op === '&&') { const l = evalExpr(e.left, env); return isTruthy(l) ? isTruthy(evalExpr(e.right, env)) : false; }
        if (e.op === '||') { const l = evalExpr(e.left, env); return isTruthy(l) ? true : isTruthy(evalExpr(e.right, env)); }
        const l = evalExpr(e.left, env), r = evalExpr(e.right, env);
        switch (e.op) {
          case '+': if (typeof l === 'string' || typeof r === 'string') return valueToString(l) + valueToString(r); return Number(l) + Number(r);
          case '-': return Number(l) - Number(r);
          case '*': return Number(l) * Number(r);
          case '/': if (Number(r) === 0) throw new ScriptError('Division by zero', e.line, e.col); return Number(l) / Number(r);
          case '%': if (Number(r) === 0) throw new ScriptError('Modulo by zero', e.line, e.col); return Number(l) % Number(r);
          case '==': return looseEq(l, r);
          case '!=': return !looseEq(l, r);
          case '<': return Number(l) < Number(r);
          case '<=': return Number(l) <= Number(r);
          case '>': return Number(l) > Number(r);
          case '>=': return Number(l) >= Number(r);
          default: throw new ScriptError(`Unknown operator "${e.op}"`, e.line, e.col);
        }
      }
      case 'call': {
        const name = e.name;
        const native = builtins[name];
        if (typeof native === 'function') {
          const args = e.args.map(a => evalExpr(a, env));
          try {
            return native(args, ctx) as ScriptValue;
          } catch (err) {
            if (err instanceof ScriptError) throw err;
            throw new ScriptError(`${name}: ${(err as Error).message}`, e.line, e.col);
          }
        }
        const fn = program.funcs[name];
        if (fn) {
          if ((currentDepth) >= maxDepth) throw new ScriptError('Script stopped: call stack too deep (possible recursion)', e.line, e.col);
          if (e.args.length !== fn.params.length) throw new ScriptError(`${name}() expects ${fn.params.length} argument(s), got ${e.args.length}`, e.line, e.col);
          const args = e.args.map(a => evalExpr(a, env));
          const fenv = new Env(globalEnv);
          fn.params.forEach((p, idx) => fenv.declare(p.name, args[idx]));
          currentDepth++;
          try {
            const sig = execStmt(fn.body, fenv);
            return sig.kind === 'return' ? sig.value : null;
          } finally { currentDepth--; }
        }
        throw new ScriptError(`Unknown function "${name}"`, e.line, e.col);
      }
    }
  }
  let currentDepth = 0;

  function assign(name: string, op: string, e: Expr, env: Env, line: number, col: number): void {
    if (!env.has(name)) throw new ScriptError(`Variable "${name}" is not defined (declare it with int/float/string/object first)`, line, col);
    const cur = env.get(name), rhs = evalExpr(e, env);
    let val: ScriptValue;
    if (op === '=') val = rhs;
    else if (op === '+=') val = (typeof cur === 'string' || typeof rhs === 'string') ? valueToString(cur) + valueToString(rhs) : Number(cur) + Number(rhs);
    else if (op === '-=') val = Number(cur) - Number(rhs);
    else if (op === '*=') val = Number(cur) * Number(rhs);
    else if (op === '/=') val = Number(rhs) === 0 ? 0 : Number(cur) / Number(rhs);
    else if (op === '%=') val = Number(rhs) === 0 ? 0 : Number(cur) % Number(rhs);
    else val = rhs;
    env.set(name, val);
  }

  function execStmt(s: Stmt, env: Env): Signal {
    tick(s.line, s.col);
    try {
      switch (s.type) {
        case 'block': {
          const benv = new Env(env);
          for (const st of s.body) {
            const sig = execStmt(st, benv);
            if (sig.kind !== 'normal') return sig;
          }
          return NORMAL;
        }
        case 'vardecl': {
          if (env.vars.has(s.name)) throw new Error(`Variable "${s.name}" is already declared in this scope`);
          let value: ScriptValue = s.declType === 'string' ? '' : s.declType === 'object' ? '@invalid' : 0;
          if (s.init) value = evalExpr(s.init, env);
          env.declare(s.name, value);
          return NORMAL;
        }
        case 'assign': assign(s.name, s.op, s.value, env, s.line, s.col); return NORMAL;
        case 'incdec': {
          const cur = env.get(s.name);
          if (cur === undefined && !env.has(s.name)) throw new Error(`Variable "${s.name}" is not defined`);
          env.set(s.name, Number(cur) + (s.op === '++' ? 1 : -1)); return NORMAL;
        }
        case 'expr': evalExpr(s.expr, env); return NORMAL;
        case 'if': return isTruthy(evalExpr(s.cond, env)) ? execStmt(s.then, env) : (s.else ? execStmt(s.else, env) : NORMAL);
        case 'while': {
          let guard = 0;
          while (isTruthy(evalExpr(s.cond, env))) {
            tick(s.line, s.col); if (++guard > 200000) throw new Error('Loop guard exceeded');
            const sig = execStmt(s.body, env);
            if (sig.kind === 'return') return sig;
            if (sig.kind === 'break') break;
          }
          return NORMAL;
        }
        case 'for': {
          const fenv = new Env(env);
          if (s.init) execStmt(s.init, fenv);
          let guard = 0;
          while (!s.cond || isTruthy(evalExpr(s.cond, fenv))) {
            tick(s.line, s.col); if (++guard > 200000) throw new Error('Loop guard exceeded');
            const sig = execStmt(s.body, fenv);
            if (sig.kind === 'return') return sig;
            if (sig.kind === 'break') break;
            if (s.update) execStmt(s.update, fenv);
          }
          return NORMAL;
        }
        case 'return': return { kind: 'return', value: s.value ? evalExpr(s.value, env) : null };
        case 'break': return { kind: 'break' };
        case 'continue': return { kind: 'continue' };
      }
    } catch (err) {
      if (err instanceof ScriptError) {
        if (err.line === 0 && err.col === 0) throw new ScriptError(err.message, s.line, s.col);
        throw err;
      }
      throw new ScriptError((err as Error).message, s.line, s.col);
    }
  }

  const fn = program.funcs[entry];
  if (!fn) throw new ScriptError(`Entry point "${entry}" was not found`);
  const fenv = new Env(globalEnv);
  if (ctx.args && ctx.args.length > 0) {
    fn.params.forEach((p, i) => fenv.declare(p.name, ctx.args[i] ?? null));
  } else {
    fn.params.forEach(p => fenv.declare(p.name, p.type === 'string' ? '' : p.type === 'object' ? '@invalid' : 0));
  }
  currentDepth = 1;
  let value: ScriptValue = null;
  try {
    const sig = execStmt(fn.body, fenv);
    if (sig.kind === 'return') value = sig.value;
  } catch (err) {
    if (err instanceof ScriptError) throw new ScriptError(err.message, err.line, err.col);
    throw err;
  }
  return { value, output, steps };
}

function looseEq(a: ScriptValue, b: ScriptValue): boolean {
  if (typeof a === 'string' || typeof b === 'string') {
    // object handles and strings compare as strings; strings compared with numbers convert
    if (typeof a === 'string' && typeof b === 'string') return a === b;
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return isTruthy(a) === isTruthy(b);
  if (typeof a === 'object' || typeof b === 'object') return a === b;
  return a === b || Number(a) === Number(b);
}

export { valueToString, typeName };

/** Format a script error for logs. */
export function formatScriptError(err: unknown): string {
  if (err instanceof ScriptError) return err.line > 0 ? `Line ${err.line}, col ${err.col}: ${err.message}` : err.message;
  return (err as Error)?.message ?? String(err);
}

/** Return true if the source parses cleanly. Used by the editor's live compiler status. */
export function checkScript(source: string): { ok: true } | { ok: false; error: string; line?: number; col?: number } {
  try { parseScript(source); return { ok: true }; }
  catch (err) {
    if (err instanceof ScriptError) return { ok: false, error: err.message, line: err.line, col: err.col };
    return { ok: false, error: (err as Error).message };
  }
}
