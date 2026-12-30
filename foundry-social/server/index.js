import { loadConfig } from './config.js'
import { openDb } from './db.js'
import { instagram } from './instagram.js'
import { notifier } from './notify.js'
import { scheduler } from './scheduler.js'
import { createApp } from './app.js'

let config
try {
  config = loadConfig()
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
const db = openDb(config.dataDir)
const ig = instagram(config)
const jobs = scheduler({ db, config, ig, notify: notifier(config) })
createApp({ db, config, ig, tick: () => void jobs.tick() }).listen(config.port, () => {
  console.log(`Foundry Social is running at http://localhost:${config.port}`)
  jobs.start()
  jobs.tick()
})
