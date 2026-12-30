// Turns "Tuesday 18:00 in New York" into a timestamp, including across clock changes.

function partsIn(timeZone, ms) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(ms)
  return Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]))
}

export function zonedToUtc(timeZone, year, month, day, hour, minute) {
  const wanted = Date.UTC(year, month - 1, day, hour, minute)
  let guess = wanted
  for (let i = 0; i < 2; i++) {
    const p = partsIn(timeZone, guess)
    guess += wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  }
  return guess
}

export function localDay(timeZone, ms) {
  const p = partsIn(timeZone, ms)
  return { ...p, key: `${p.year}-${p.month}-${p.day}` }
}

export function isTimeZone(value) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return typeof value === 'string' && value.length > 0
  } catch {
    return false
  }
}

// Every upcoming occurrence of the weekly slots, soonest first.
export function upcomingSlots(slots, timeZone, from, days) {
  const today = localDay(timeZone, from)
  const found = []
  for (let i = 0; i <= days; i++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + i))
    for (const slot of slots) {
      if (slot.weekday !== date.getUTCDay()) continue
      const [hour, minute] = slot.time.split(':').map(Number)
      const at = zonedToUtc(timeZone, date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour, minute)
      if (at > from && at <= from + days * 86_400_000) found.push({ at, goal: slot.goal, brand: slot.brand })
    }
  }
  return found.sort((a, b) => a.at - b.at)
}
