import dayjs from "dayjs"

import type { ScheduleType } from "./types"

export const getNextExecutions = (schedule: ScheduleType, count = 5): dayjs.Dayjs[] => {
  const now = dayjs()
  const executions: dayjs.Dayjs[] = []

  switch (schedule.type) {
    case "once": {
      const executeTime = dayjs(schedule.date)
      if (executeTime.isAfter(now)) {
        executions.push(executeTime)
      }
      break
    }
    case "daily": {
      const time = dayjs(schedule.timeOfDay)
      let nextExecution = now.hour(time.hour()).minute(time.minute()).second(0).millisecond(0)

      if (!nextExecution.isAfter(now)) {
        nextExecution = nextExecution.add(1, "day")
      }

      for (let i = 0; i < count; i++) {
        executions.push(nextExecution.add(i, "day"))
      }
      break
    }
    case "weekly": {
      const time = dayjs(schedule.timeOfDay)
      let nextExecution = now
        .day(schedule.dayOfWeek)
        .hour(time.hour())
        .minute(time.minute())
        .second(0)
        .millisecond(0)

      if (!nextExecution.isAfter(now) || nextExecution.day() !== schedule.dayOfWeek) {
        nextExecution = nextExecution.add(1, "week").day(schedule.dayOfWeek)
      }

      for (let i = 0; i < count; i++) {
        executions.push(nextExecution.add(i, "week"))
      }
      break
    }
    case "monthly": {
      const time = dayjs(schedule.timeOfDay)
      for (let offset = 0; offset <= count; offset++) {
        const month = now.startOf("month").add(offset, "month")
        const next = month
          .date(Math.min(schedule.dayOfMonth, month.daysInMonth()))
          .hour(time.hour())
          .minute(time.minute())
        if (next.isAfter(now)) executions.push(next)
        if (executions.length === count) break
      }
      break
    }
  }
  return executions
}
