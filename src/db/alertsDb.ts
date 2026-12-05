import { Capacitor } from '@capacitor/core'
import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite'

export type AlertType = 'hr' | 'spo2' | 'both'
export type AlertSeverity = 'danger' | 'warning' | 'recovered'

export interface AlertRecord {
  id: string
  type: AlertType
  severity: AlertSeverity
  badge: string
  time: string
  title: string
  detail: string
  hr: number
  spo2: number
  recovery: string
  createdAt: number
}

const DB_NAME = 'sports_alerts'
const FALLBACK_KEY = 'sports_alerts_sqlite_fallback_v1'

let sqliteConn: SQLiteDBConnection | null = null
let initPromise: Promise<void> | null = null

async function getNativeDb(): Promise<SQLiteDBConnection> {
  if (sqliteConn) return sqliteConn

  const sqlite = new SQLiteConnection(CapacitorSQLite)
  const isConsistent = (await sqlite.checkConnectionsConsistency()).result
  const isConn = (await sqlite.isConnection(DB_NAME, false)).result

  const db =
    isConsistent && isConn
      ? await sqlite.retrieveConnection(DB_NAME, false)
      : await sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false)

  await db.open()
  await db.execute(`
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      severity TEXT NOT NULL,
      badge TEXT NOT NULL,
      time TEXT NOT NULL,
      title TEXT NOT NULL,
      detail TEXT NOT NULL,
      hr INTEGER NOT NULL,
      spo2 INTEGER NOT NULL,
      recovery TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)

  sqliteConn = db
  return db
}

function readFallback(): AlertRecord[] {
  try {
    const raw = window.localStorage.getItem(FALLBACK_KEY)
    if (!raw) return []
    return JSON.parse(raw) as AlertRecord[]
  } catch {
    return []
  }
}

function writeFallback(records: AlertRecord[]): void {
  try {
    window.localStorage.setItem(FALLBACK_KEY, JSON.stringify(records))
  } catch {
    // Ignore storage quota errors in restricted webviews
  }
}

/**
 * Initializes the local SQLite database on native Android/iOS,
 * or seeds the browser fallback store when running in web preview.
 */
export async function initAlertsDb(): Promise<'sqlite' | 'web-fallback'> {
  if (!Capacitor.isNativePlatform()) {
    readFallback()
    return 'web-fallback'
  }

  if (!initPromise) {
    initPromise = getNativeDb().then(() => undefined)
  }
  await initPromise
  return 'sqlite'
}

/** Fetches all stored alert records ordered newest-first. */
export async function getAlerts(): Promise<AlertRecord[]> {
  if (!Capacitor.isNativePlatform()) {
    return readFallback().sort((a, b) => b.createdAt - a.createdAt)
  }

  const db = await getNativeDb()
  const res = await db.query('SELECT * FROM alerts ORDER BY created_at DESC;')
  return (res.values ?? []).map((row) => ({
    id: String(row.id),
    type: row.type as AlertType,
    severity: row.severity as AlertSeverity,
    badge: String(row.badge),
    time: String(row.time),
    title: String(row.title),
    detail: String(row.detail),
    hr: Number(row.hr),
    spo2: Number(row.spo2),
    recovery: String(row.recovery),
    createdAt: Number(row.created_at),
  }))
}

/** Persists a new alert record into local SQLite storage. */
export async function insertAlert(record: AlertRecord): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    const current = readFallback()
    writeFallback([record, ...current])
    return
  }

  const db = await getNativeDb()
  await db.run(
    `INSERT OR REPLACE INTO alerts (id, type, severity, badge, time, title, detail, hr, spo2, recovery, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      record.id,
      record.type,
      record.severity,
      record.badge,
      record.time,
      record.title,
      record.detail,
      record.hr,
      record.spo2,
      record.recovery,
      record.createdAt,
    ],
  )
}

/** Clears all stored alert records from local SQLite storage. */
export async function clearAlerts(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    writeFallback([])
    return
  }

  const db = await getNativeDb()
  await db.execute('DELETE FROM alerts;')
}
