import Dexie from 'dexie'
import { isBeanMessage } from '../domain/beans.js'

export function createDatabase() {
  const DATABASE_NAME = 'orders'
  const db = new Dexie(DATABASE_NAME)

  // Versions 1-3 mirror the schemas used by the full extension so existing Lite
  // installs keep their recent orders. Version 4 removes the unused task-log
  // table and keeps only bean check-in messages.
  db.version(1).stores({
    orders: '++id,timestamp',
    messages: '++id,type,timestamp'
  })
  db.version(2).stores({
    orders: '++id,timestamp',
    messages: '++id,type,timestamp'
  })
  db.version(3).stores({
    orders: '++id,timestamp',
    messages: '++id,type,timestamp',
    taskLogs: '++id,taskId,timestamp'
  })
  db.version(4).stores({
    orders: '++id,timestamp',
    messages: '++id,type,timestamp',
    taskLogs: null
  }).upgrade(async transaction => {
    await transaction.table('messages').filter(message => !isBeanMessage(message)).delete()
  })

  return db
}
