import { Button } from "@follow/components/ui/button/index.js"
import { useCallback } from "react"
import { useTranslation } from "react-i18next"

import { useIsPaymentEnabled } from "~/atoms/server-configs"
import { useDialog, useModalStack } from "~/components/ui/modal/stacked/hooks"
import { useDesktopByok } from "~/lib/desktop-byok"
import {
  AITaskList,
  AITaskModal,
  useAITaskPlanLimit,
  useCanCreateNewAITask,
} from "~/modules/ai-task"
import { deleteTask, runTask, useDeviceTasks } from "~/modules/ai-task/device-tasks"
import { useSetSettingTab } from "~/modules/settings/modal/context"

export const TaskSchedulingSection = () => {
  const { present } = useModalStack()
  const direct = useDesktopByok((s) => s.enabled)
  const configured = useDesktopByok((s) => !!s.model)
  const cloudCanCreate = useCanCreateNewAITask()
  const canCreateNewTask = direct ? configured : cloudCanCreate
  const isNotInPlan = useAITaskPlanLimit() === 0 && !direct
  const isPaymentEnabled = useIsPaymentEnabled()
  const setTab = useSetSettingTab()
  const { t } = useTranslation("ai")

  const handleCreateTask = useCallback(() => {
    present({
      title: t("tasks.modal.new_title"),
      content: () => <AITaskModal />,
    })
  }, [present, t])

  return (
    <div className="-mt-4 space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs text-text-secondary">
            {t(direct ? "byok.device.tasks" : "tasks.manage.desc")}
            {isNotInPlan ? (
              <>
                <span className="text-red"> {t("tasks.manage.not_in_plan")}</span>
                {isPaymentEnabled && (
                  <button
                    type="button"
                    className="ml-1 text-accent hover:underline"
                    onClick={() => setTab("plan")}
                  >
                    {t("subscription.actions.upgrade", { ns: "settings" })}
                  </button>
                )}
              </>
            ) : (
              !direct &&
              !canCreateNewTask && (
                <span className="text-red"> {t("tasks.manage.limit_reached")}</span>
              )
            )}
          </div>
        </div>

        <Button
          disabled={!canCreateNewTask}
          size={"sm"}
          variant={"outline"}
          onClick={handleCreateTask}
          buttonClassName="!-translate-y-7 shrink-0"
        >
          <i className="i-mgc-add-cute-re mr-2 size-4" />
          {t("tasks.actions.new_task")}
        </Button>
      </div>

      {direct ? <DeviceTaskList /> : <AITaskList />}
    </div>
  )
}

function DeviceTaskList() {
  const list = useDeviceTasks()
  const configured = useDesktopByok((s) => !!s.model)
  const { t } = useTranslation("ai")
  const { present } = useModalStack()
  const { ask } = useDialog()
  return (
    <div className="space-y-2">
      {list.map((task) => (
        <div key={task.id} className="rounded-lg border border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h4 className="truncate text-sm font-medium">{task.name}</h4>
              <div className="text-xs text-text-secondary">
                {task.next ? new Date(task.next).toLocaleString() : ""}
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={!configured || task.running}
              onClick={() => void runTask(task.id)}
            >
              {task.running ? "…" : t("byok.device.run")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={task.running}
              aria-label={t("tasks.actions.edit_task")}
              onClick={() =>
                present({
                  title: t("tasks.modal.edit_title"),
                  content: () => <AITaskModal task={task} />,
                })
              }
            >
              <i className="i-mgc-edit-cute-re" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={task.running}
              aria-label={t("tasks.actions.delete_task")}
              onClick={async () => {
                if (
                  await ask({
                    title: t("tasks.modal.delete_title"),
                    message: t("tasks.modal.delete_confirm", { name: task.name }),
                    variant: "danger",
                  })
                )
                  deleteTask(task.id)
              }}
            >
              <i className="i-mgc-delete-2-cute-re" />
            </Button>
          </div>
          {task.result && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-text-secondary">
                {t("byok.device.result")} · {new Date(task.last || 0).toLocaleString()}
              </summary>
              <div className="mt-2 whitespace-pre-wrap break-words">{task.result}</div>
            </details>
          )}
        </div>
      ))}
    </div>
  )
}
