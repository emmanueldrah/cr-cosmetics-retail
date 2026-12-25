/** Minimal Neon-like tagged template adapter backed by an in-memory PGlite database. */
export function createSql(db) {
  const skipCreateExtension = (text) => /^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto/i.test(text)
  const snapshot = (strings, values) => {
    let text = strings[0]
    for (let index = 0; index < values.length; index += 1) text += `$${index + 1}${strings[index + 1]}`
    return { text, values }
  }
  const run = async (executor, { text, values }) => {
    if (skipCreateExtension(text)) return []
    const result = await executor.query(text, values)
    return result.rows
  }
  const sql = (strings, ...values) => {
    const query = snapshot(strings, values)
    return {
      __query: query,
      then(resolve, reject) {
        run(db, query).then(resolve, reject)
      },
    }
  }
  sql.transaction = async (queries) => db.transaction(async (tx) => {
    const results = []
    for (const query of queries) {
      results.push(await run(tx, query.__query ?? query))
    }
    return results
  })
  return sql
}
