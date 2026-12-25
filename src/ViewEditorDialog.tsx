import { ArrowLeft, ArrowRight, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RefObject, SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

import { formatWorkbenchActionError } from './i18n'
import type { WorkbenchActionResult } from './i18n'
import type { SchemaConfig, ViewsConfig } from './records'
import {
  createViewInConfig,
  deleteViewInConfig,
  reorderViewsInConfig,
  updateViewInConfig
} from './views'

export interface ViewEditorDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly requestCloseRef?: RefObject<(() => void) | null>
  readonly mode: 'create' | 'edit'
  readonly viewId?: string
  readonly schema: SchemaConfig
  readonly views: ViewsConfig
  readonly viewsRaw?: string | null
  readonly portalContainer?: HTMLElement | null
  readonly onSaveViews: (
    nextViews: ViewsConfig,
    options?: { readonly expectedViewsRaw?: string }
  ) => Promise<WorkbenchActionResult<string>>
  readonly onSavedViewId?: (viewId: string | null) => void
}

export function ViewEditorDialog({
  open,
  onOpenChange,
  requestCloseRef,
  mode,
  viewId,
  schema,
  views,
  viewsRaw = null,
  portalContainer,
  onSaveViews,
  onSavedViewId
}: ViewEditorDialogProps) {
  const { t } = useTranslation()
  const wasOpenRef = useRef(false)
  const editSessionIdRef = useRef(0)
  const baseViewsRawRef = useRef<string | undefined>(viewsRaw ?? undefined)
  const keepEditingRef = useRef<HTMLButtonElement | null>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const [name, setName] = useState('')
  const [selectedTemplates, setSelectedTemplates] = useState<string[]>([])
  const [setAsDefault, setSetAsDefault] = useState(false)
  const [initialSnapshot, setInitialSnapshot] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      editSessionIdRef.current += 1
      baseViewsRawRef.current = viewsRaw ?? undefined
      const existing =
        mode === 'edit' && viewId ? views.views.find((item) => item.id === viewId) : undefined
      const initName = existing?.name ?? ''
      const initTemplates = existing ? [...existing.templates] : []
      const initDefault = existing ? views.defaultView === existing.id : false
      setName(initName)
      setSelectedTemplates(initTemplates)
      setSetAsDefault(initDefault)
      setInitialSnapshot(
        JSON.stringify({ name: initName, templates: initTemplates, def: initDefault })
      )
      setError(null)
      setSaving(false)
      setConfirmDeleteOpen(false)
      setDiscardConfirmOpen(false)
    } else if (!open && wasOpenRef.current) {
      editSessionIdRef.current += 1
      setDiscardConfirmOpen(false)
    }
    wasOpenRef.current = open
  }, [open, mode, viewId, views, viewsRaw])

  const isDirty =
    JSON.stringify({ name, templates: selectedTemplates, def: setAsDefault }) !== initialSnapshot

  const requestClose = () => {
    if (saving) return
    if (confirmDeleteOpen) {
      setConfirmDeleteOpen(false)
      return
    }
    if (discardConfirmOpen) {
      setDiscardConfirmOpen(false)
      return
    }
    if (isDirty) {
      const doc = portalContainer?.ownerDocument ?? document
      lastFocusedRef.current = doc.activeElement instanceof HTMLElement ? doc.activeElement : null
      setDiscardConfirmOpen(true)
      return
    }
    onOpenChange(false)
  }

  useEffect(() => {
    if (!requestCloseRef) return undefined
    requestCloseRef.current = requestClose
    return () => {
      if (requestCloseRef.current === requestClose) {
        requestCloseRef.current = null
      }
    }
  })

  const templateEntries = Object.entries(schema.templates)
  const currentViewIndex =
    mode === 'edit' && viewId ? views.views.findIndex((item) => item.id === viewId) : -1

  const toggleTemplate = (tplId: string) => {
    setSelectedTemplates((prev) =>
      prev.includes(tplId) ? prev.filter((id) => id !== tplId) : [...prev, tplId]
    )
    setError(null)
  }

  const handleReorder = async (delta: -1 | 1) => {
    if (!viewId || saving) return
    const sessionId = editSessionIdRef.current
    setSaving(true)
    setError(null)
    try {
      const next = reorderViewsInConfig(views, viewId, delta)
      const res = await onSaveViews(next, { expectedViewsRaw: baseViewsRawRef.current })
      if (editSessionIdRef.current !== sessionId) return
      if (!res.ok) {
        setError(formatWorkbenchActionError(t, res.reason, res.detail))
      } else {
        baseViewsRawRef.current = res.data
      }
    } finally {
      if (editSessionIdRef.current === sessionId) {
        setSaving(false)
      }
    }
  }

  const handleDelete = async () => {
    if (!viewId || saving) return
    const sessionId = editSessionIdRef.current
    setSaving(true)
    setError(null)
    try {
      const next = deleteViewInConfig(views, viewId)
      const res = await onSaveViews(
        next,
        baseViewsRawRef.current !== undefined
          ? { expectedViewsRaw: baseViewsRawRef.current }
          : undefined
      )
      if (editSessionIdRef.current !== sessionId) return
      if (!res.ok) {
        setError(formatWorkbenchActionError(t, res.reason, res.detail))
        return
      }
      setConfirmDeleteOpen(false)
      onSavedViewId?.(null)
      onOpenChange(false)
    } finally {
      if (editSessionIdRef.current === sessionId) {
        setSaving(false)
      }
    }
  }

  const handleSubmit = async (evt: SyntheticEvent<HTMLFormElement>) => {
    evt.preventDefault()
    if (saving) return
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      setError(t('viewEditor.validation.nameRequired'))
      return
    }
    if (selectedTemplates.length === 0) {
      setError(t('viewEditor.validation.templatesRequired'))
      return
    }
    const sessionId = editSessionIdRef.current
    setSaving(true)
    setError(null)
    try {
      if (mode === 'create') {
        const created = createViewInConfig(views, {
          name: trimmed,
          templates: selectedTemplates,
          setAsDefault
        })
        const res = await onSaveViews(
          created.views,
          baseViewsRawRef.current !== undefined
            ? { expectedViewsRaw: baseViewsRawRef.current }
            : undefined
        )
        if (editSessionIdRef.current !== sessionId) return
        if (!res.ok) {
          setError(formatWorkbenchActionError(t, res.reason, res.detail))
          return
        }
        onSavedViewId?.(created.viewId)
      } else if (viewId) {
        const updated = updateViewInConfig(views, viewId, {
          name: trimmed,
          templates: selectedTemplates,
          setAsDefault
        })
        const res = await onSaveViews(
          updated,
          baseViewsRawRef.current !== undefined
            ? { expectedViewsRaw: baseViewsRawRef.current }
            : undefined
        )
        if (editSessionIdRef.current !== sessionId) return
        if (!res.ok) {
          setError(formatWorkbenchActionError(t, res.reason, res.detail))
          return
        }
        onSavedViewId?.(viewId)
      }
      onOpenChange(false)
    } finally {
      if (editSessionIdRef.current === sessionId) {
        setSaving(false)
      }
    }
  }

  const existingView =
    mode === 'edit' && viewId ? views.views.find((item) => item.id === viewId) : undefined

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            requestClose()
          } else {
            onOpenChange(true)
          }
        }}
      >
        <DialogContent
          container={portalContainer ?? null}
          closeLabel={t('actions.close')}
          maxWidthClassName="max-w-[520px]"
        >
          <DialogHeader>
            <DialogTitle>
              {mode === 'edit' ? t('viewEditor.editTitle') : t('viewEditor.createTitle')}
            </DialogTitle>
            <DialogDescription>{t('viewEditor.description')}</DialogDescription>
          </DialogHeader>

          <form
            className="flex min-h-0 flex-1 flex-col"
            noValidate
            onSubmit={(evt) => void handleSubmit(evt)}
          >
            <DialogBody className="flex flex-col gap-4">
              {error ? (
                <p
                  role="alert"
                  className="rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3 py-2 text-[12.5px] text-cb-danger"
                >
                  {error}
                </p>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <label htmlFor="cb-view-name" className="text-[12.5px] font-cb-body text-cb-ink">
                  {t('viewEditor.nameLabel')}
                </label>
                <Input
                  id="cb-view-name"
                  value={name}
                  placeholder={t('viewEditor.namePlaceholder')}
                  onChange={(evt) => {
                    setName(evt.currentTarget.value)
                    setError(null)
                  }}
                />
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-[12.5px] font-cb-body text-cb-ink">
                  {t('viewEditor.templatesLabel')}
                </span>
                {templateEntries.length === 0 ? (
                  <p className="text-[12.5px] text-cb-label">{t('viewEditor.templatesEmpty')}</p>
                ) : (
                  <div className="flex flex-col gap-1.5 rounded-cb-card border border-solid border-cb-line bg-cb-subtle/60 p-3">
                    {templateEntries.map(([tplId, tpl]) => (
                      <label
                        key={tplId}
                        className="flex cursor-pointer items-center justify-between gap-2 text-[13px] text-cb-ink"
                      >
                        <span className="inline-flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedTemplates.includes(tplId)}
                            onChange={() => toggleTemplate(tplId)}
                          />
                          <span>{tpl.name}</span>
                        </span>
                        {!tpl.enabled ? (
                          <Badge variant="neutral" className="h-[20px] px-1.5 text-[10.5px]">
                            {t('workbench.records.templateBadgeDisabled')}
                          </Badge>
                        ) : null}
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-cb-text">
                <input
                  type="checkbox"
                  checked={setAsDefault}
                  onChange={(evt) => setSetAsDefault(evt.currentTarget.checked)}
                />
                {t('viewEditor.defaultViewLabel')}
              </label>

              {mode === 'edit' && existingView ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-solid border-cb-line pt-3">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={saving || currentViewIndex <= 0}
                      onClick={() => void handleReorder(-1)}
                    >
                      <ArrowLeft data-icon="inline-start" aria-hidden="true" />
                      {t('viewEditor.moveLeft')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={saving || currentViewIndex >= views.views.length - 1}
                      onClick={() => void handleReorder(1)}
                    >
                      <ArrowRight data-icon="inline-start" aria-hidden="true" />
                      {t('viewEditor.moveRight')}
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-cb-danger hover:bg-cb-danger-bg hover:text-cb-danger"
                    disabled={saving}
                    onClick={() => setConfirmDeleteOpen(true)}
                  >
                    <Trash2 data-icon="inline-start" aria-hidden="true" />
                    {t('actions.deleteView')}
                  </Button>
                </div>
              ) : null}
            </DialogBody>

            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t('actions.saving') : t('actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={discardConfirmOpen} onOpenChange={setDiscardConfirmOpen}>
        <AlertDialogContent container={portalContainer ?? null} initialFocus={keepEditingRef}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirmDialogs.discardDraft.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('confirmDialogs.discardDraft.description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              ref={keepEditingRef}
              type="button"
              variant="outline"
              onClick={() => {
                setDiscardConfirmOpen(false)
                queueMicrotask(() => {
                  lastFocusedRef.current?.focus()
                })
              }}
            >
              {t('confirmDialogs.discardDraft.keepButton')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setDiscardConfirmOpen(false)
                onOpenChange(false)
              }}
            >
              {t('confirmDialogs.discardDraft.discardButton')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent container={portalContainer ?? null}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('viewEditor.deleteConfirmTitle', { name: existingView?.name ?? name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('viewEditor.deleteConfirmDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmDeleteOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() => void handleDelete()}
            >
              {t('actions.delete')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
