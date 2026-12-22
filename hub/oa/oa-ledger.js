import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

// The database holds fingerprints, not invoices or OA credentials. SQLite's
// unique key is the final cross-session / cross-process gate before dispatch.
export class Ledger {
  constructor(path){
    this.db=new DatabaseSync(path)
    this.db.exec(`
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS operations(
        scope TEXT PRIMARY KEY, attempt TEXT UNIQUE NOT NULL,
        signature TEXT NOT NULL, baseline TEXT NOT NULL, reference TEXT,
        created TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
      )`)
  }
  consume(session,rpc){
    return this.db.prepare('INSERT OR IGNORE INTO commands VALUES (?)').run(digest([session,rpc])).changes===1
  }
  get(scope){
    const record=this.db.prepare('SELECT * FROM operations WHERE scope=?').get(scope)
    if(record)record.baseline=JSON.parse(record.baseline)
    return record
  }
  reserve({scope,attempt,signature,baseline,retryAttempt}){
    if(retryAttempt){
      // Never drop the old guard on read, cancellation or a competing grant.
      return this.db.prepare('UPDATE operations SET attempt=?, baseline=?, created=CURRENT_TIMESTAMP WHERE scope=? AND attempt=? AND signature=? AND reference IS NULL')
        .run(attempt,JSON.stringify(baseline),scope,retryAttempt,signature).changes===1
    }
    return this.db.prepare('INSERT OR IGNORE INTO operations(scope,attempt,signature,baseline) VALUES (?,?,?,?)')
      .run(scope,attempt,signature,JSON.stringify(baseline)).changes===1
  }
  link(scope,attempt,number){
    return this.db.prepare('UPDATE operations SET reference=? WHERE scope=? AND attempt=? AND (reference IS NULL OR reference=?)').run(number,scope,attempt,number).changes===1
  }
  release(scope,attempt){
    this.db.prepare('DELETE FROM operations WHERE scope=? AND attempt=?').run(scope,attempt)
  }
  close(){this.db.close()}
}
