import {
  PinnedList,
  PinnedListItem,
  PinnedListItems,
  PinnedListPinned,
  PinnedListTrigger,
  PinnedListUnpinned
} from '@animate-ui/react/primitives/pinned-list'
import { useMotionTokens, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { LoaderCircle, Pin, X } from 'lucide-react'
import { AnimatePresence, motion, useAnimate } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { RefObject, SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Trash2 } from '@/components/animate-ui/icons'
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
import { cn } from '@/components/ui/cn'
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
import { SlidingCount } from '@/components/ui/sliding-count'
import { Textarea } from '@/components/ui/textarea'

import { formatWorkbenchActionError } from './i18n'
import type { WorkbenchActionResult } from './i18n'
import type { SchemaConfig, ViewsConfig } from './records'
import { createViewInConfig, deleteViewInConfig, updateViewInConfig } from './views'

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
  const motionTokens = useMotionTokens()
  const reduceMotion = useShouldReduceMotion()
  const [nameFieldScope, animateNameField] = useAnimate<HTMLDivElement>()
  const wasOpenRef = useRef(false)
  const editSessionIdRef = useRef(0)
  const baseViewsRawRef = useRef<string | undefined>(viewsRaw ?? undefined)
  const keepEditingRef = useRef<HTMLButtonElement | null>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const descInputRef = useRef<HTMLTextAreaElement | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selectedTemplates, setSelectedTemplates] = useState<string[]>([])
  const [dialogSessionKey, setDialogSessionKey] = useState(0)
  const [initialSnapshot, setInitialSnapshot] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      editSessionIdRef.current += 1
      setDialogSessionKey(editSessionIdRef.current)
      baseViewsRawRef.current = viewsRaw ?? undefined
      const existing =
        mode === 'edit' && viewId ? views.views.find((item) => item.id === viewId) : undefined
      const initName = existing?.name ?? ''
      const initDescription = existing?.description ?? ''
      const initTemplates = existing ? [...existing.templates] : []
      setName(initName)
      setDescription(initDescription)
      setSelectedTemplates(initTemplates)
      setInitialSnapshot(
        JSON.stringify({
          name: initName,
          desc: initDescription,
          templates: initTemplates
        })
      )
      setNameError(null)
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
    JSON.stringify({
      name,
      desc: description,
      templates: selectedTemplates
    }) !== initialSnapshot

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
  const templateById = new Map(templateEntries)
  const pinnedEntries = selectedTemplates
    .map((tplId) => {
      const tpl = templateById.get(tplId)
      return tpl ? ([tplId, tpl] as const) : null
    })
    .filter(
      (entry): entry is readonly [string, SchemaConfig['templates'][string]] => entry !== null
    )
  const selectedSet = new Set(selectedTemplates)
  const unpinnedEntries = templateEntries.filter(([tplId]) => !selectedSet.has(tplId))

  const toggleTemplate = (tplId: string) => {
    setSelectedTemplates((prev) =>
      prev.includes(tplId) ? prev.filter((id) => id !== tplId) : [...prev, tplId]
    )
    setError(null)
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

  const triggerNameShake = () => {
    if (reduceMotion || !nameFieldScope.current) return
    const s = motionTokens.shift.shake
    void animateNameField(
      nameFieldScope.current,
      { x: [0, -s, s, -0.66 * s, 0.66 * s, -0.33 * s, 0.33 * s, 0] },
      motionTokens.transition.shake
    )
  }

  const handleSubmit = async (evt: SyntheticEvent<HTMLFormElement>) => {
    evt.preventDefault()
    if (saving) return
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      setNameError(t('viewEditor.validation.nameRequired'))
      triggerNameShake()
      nameInputRef.current?.focus()
      return
    }
    const sessionId = editSessionIdRef.current
    setSaving(true)
    setNameError(null)
    setError(null)
    try {
      if (mode === 'create') {
        const created = createViewInConfig(views, {
          name: trimmed,
          description,
          templates: selectedTemplates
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
          description,
          templates: selectedTemplates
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
          maxWidthClassName="max-w-[540px]"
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
              <AnimatePresence initial={false}>
                {error ? (
                  <motion.div
                    key="submit-error"
                    initial={{ height: 0, opacity: 0, filter: motionTokens.blur.disclosure }}
                    animate={{
                      height: 'auto',
                      opacity: 1,
                      filter: 'blur(0px)',
                      transitionEnd: { filter: 'none' }
                    }}
                    exit={{
                      height: 0,
                      opacity: 0,
                      filter: motionTokens.blur.disclosure,
                      transition: motionTokens.transition.fade
                    }}
                    transition={motionTokens.transition.disclosure}
                    className="overflow-hidden"
                  >
                    <p
                      role="alert"
                      className="rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3 py-2 text-cb-body-sm text-cb-danger"
                    >
                      {error}
                    </p>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="cb-view-name" className="text-cb-body-sm font-cb-body text-cb-ink">
                  {t('viewEditor.nameLabel')}
                  <span
                    className="ml-1 text-cb-danger"
                    title={t('recordEditor.requiredBadge')}
                    aria-hidden="true"
                  >
                    *
                  </span>
                </label>
                <div ref={nameFieldScope} className="relative flex items-center">
                  <Input
                    ref={nameInputRef}
                    id="cb-view-name"
                    required
                    value={name}
                    placeholder={t('viewEditor.namePlaceholder')}
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={nameError ? 'cb-view-name-error' : undefined}
                    className={cn(
                      name.length > 0 && 'pr-8',
                      nameError && 'border-cb-danger hover:border-cb-danger'
                    )}
                    onChange={(evt) => {
                      setName(evt.currentTarget.value)
                      setNameError(null)
                      setError(null)
                    }}
                  />
                  {name.length > 0 && !saving ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="absolute right-1.5 text-cb-faint hover:text-cb-ink"
                      aria-label={t('viewEditor.clearName')}
                      onClick={() => {
                        setName('')
                        setNameError(null)
                        setError(null)
                        nameInputRef.current?.focus()
                      }}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
                <AnimatePresence initial={false}>
                  {nameError ? (
                    <motion.div
                      key="name-error"
                      initial={{ height: 0, opacity: 0, filter: motionTokens.blur.icon }}
                      animate={{
                        height: 'auto',
                        opacity: 1,
                        filter: 'blur(0px)',
                        transitionEnd: { filter: 'none' }
                      }}
                      exit={{
                        height: 0,
                        opacity: 0,
                        filter: motionTokens.blur.icon,
                        transition: motionTokens.transition.fade
                      }}
                      transition={motionTokens.transition.disclosure}
                      className="overflow-hidden"
                    >
                      <p
                        id="cb-view-name-error"
                        role="alert"
                        className="pt-0.5 text-cb-caption-lg text-cb-danger"
                      >
                        {nameError}
                      </p>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="cb-view-desc" className="text-cb-body-sm font-cb-body text-cb-ink">
                  {t('viewEditor.descLabel')}
                </label>
                <div className="relative">
                  <Textarea
                    ref={descInputRef}
                    id="cb-view-desc"
                    rows={2}
                    value={description}
                    placeholder={t('viewEditor.descPlaceholder')}
                    className={description.length > 0 ? 'min-h-[64px] pr-8' : 'min-h-[64px]'}
                    onChange={(evt) => {
                      setDescription(evt.currentTarget.value)
                      setError(null)
                    }}
                  />
                  {description.length > 0 && !saving ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="absolute top-1.5 right-1.5 text-cb-faint hover:text-cb-ink"
                      aria-label={t('viewEditor.clearDesc')}
                      onClick={() => {
                        setDescription('')
                        setError(null)
                        descInputRef.current?.focus()
                      }}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-cb-body-sm font-cb-body text-cb-ink">
                  {t('viewEditor.templatesLabel')}
                </span>
                {templateEntries.length === 0 ? (
                  <p className="text-cb-body-sm text-cb-label">{t('viewEditor.templatesEmpty')}</p>
                ) : (
                  <PinnedList
                    onPinnedChange={toggleTemplate}
                    className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
                  >
                    <PinnedListPinned className="flex min-h-[156px] flex-col rounded-cb-card border border-solid border-cb-line bg-cb-subtle/50 p-2.5">
                      <div className="flex items-center justify-between gap-2 px-1 pb-2">
                        <span className="text-cb-caption-lg font-normal text-cb-label">
                          {t('viewEditor.pinnedLabel')}
                        </span>
                        <SlidingCount
                          key={dialogSessionKey}
                          value={pinnedEntries.length}
                          className="min-w-5 rounded-cb-pill bg-cb-soft px-1.5 py-0.5 text-cb-badge font-normal text-cb-accent"
                        />
                      </div>
                      <PinnedListItems className="flex flex-1 flex-col gap-1.5">
                        {pinnedEntries.length === 0 ? (
                          <div className="flex flex-1 items-center justify-center rounded-cb-control border border-dashed border-cb-line px-3 py-4 text-center text-cb-caption-lg text-cb-faint">
                            {t('viewEditor.pinnedEmpty')}
                          </div>
                        ) : (
                          pinnedEntries.map(([tplId, tpl]) => (
                            <PinnedListItem key={tplId} id={tplId} customTrigger>
                              <PinnedListTrigger
                                type="button"
                                aria-pressed={true}
                                className="group/pin flex w-full items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-line bg-cb-bg px-2.5 py-2 text-left text-cb-body-sm font-normal text-cb-ink shadow-cb-secondary transition-colors outline-none hover:border-cb-accent/40 hover:bg-cb-surface focus-visible:border-cb-accent"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="truncate font-normal">{tpl.name}</span>
                                  {!tpl.enabled ? (
                                    <Badge
                                      variant="neutral"
                                      className="h-cb-badge-md shrink-0 px-1.5 text-cb-badge"
                                    >
                                      {t('workbench.records.templateBadgeDisabled')}
                                    </Badge>
                                  ) : null}
                                </span>
                                <Pin
                                  className="size-3.5 shrink-0 fill-current text-cb-accent transition-transform duration-200 group-hover/pin:-rotate-12"
                                  aria-hidden="true"
                                />
                              </PinnedListTrigger>
                            </PinnedListItem>
                          ))
                        )}
                      </PinnedListItems>
                    </PinnedListPinned>

                    <PinnedListUnpinned className="flex min-h-[156px] flex-col rounded-cb-card border border-solid border-cb-line bg-cb-subtle/30 p-2.5">
                      <div className="flex items-center justify-between gap-2 px-1 pb-2">
                        <span className="text-cb-caption-lg font-normal text-cb-label">
                          {t('viewEditor.unpinnedLabel')}
                        </span>
                        <SlidingCount
                          key={dialogSessionKey}
                          value={unpinnedEntries.length}
                          className="min-w-5 rounded-cb-pill bg-cb-tag px-1.5 py-0.5 text-cb-badge font-normal text-cb-label"
                        />
                      </div>
                      <PinnedListItems className="flex flex-1 flex-col gap-1.5">
                        {unpinnedEntries.length === 0 ? (
                          <div className="flex flex-1 items-center justify-center rounded-cb-control border border-dashed border-cb-line px-3 py-4 text-center text-cb-caption-lg text-cb-faint">
                            {t('viewEditor.unpinnedEmpty')}
                          </div>
                        ) : (
                          unpinnedEntries.map(([tplId, tpl]) => (
                            <PinnedListItem key={tplId} id={tplId} customTrigger>
                              <PinnedListTrigger
                                type="button"
                                aria-pressed={false}
                                className="group/pin flex w-full items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-line/80 bg-cb-bg/75 px-2.5 py-2 text-left text-cb-body-sm font-normal text-cb-text transition-colors outline-none hover:border-cb-outline hover:bg-cb-bg hover:text-cb-ink focus-visible:border-cb-accent"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="truncate font-normal">{tpl.name}</span>
                                  {!tpl.enabled ? (
                                    <Badge
                                      variant="neutral"
                                      className="h-cb-badge-md shrink-0 px-1.5 text-cb-badge"
                                    >
                                      {t('workbench.records.templateBadgeDisabled')}
                                    </Badge>
                                  ) : null}
                                </span>
                                <Pin
                                  className="size-3.5 shrink-0 text-cb-faint opacity-70 transition-[color,opacity,transform] duration-200 group-hover/pin:rotate-12 group-hover/pin:text-cb-accent group-hover/pin:opacity-100"
                                  aria-hidden="true"
                                />
                              </PinnedListTrigger>
                            </PinnedListItem>
                          ))
                        )}
                      </PinnedListItems>
                    </PinnedListUnpinned>
                  </PinnedList>
                )}
              </div>
            </DialogBody>

            <DialogFooter
              className={mode === 'edit' && existingView ? 'justify-between' : undefined}
            >
              {mode === 'edit' && existingView ? (
                <Button
                  animateIcon
                  type="button"
                  variant="ghost"
                  className="text-cb-danger hover:bg-cb-danger-bg hover:text-cb-danger"
                  disabled={saving}
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  <Trash2 data-icon="inline-start" aria-hidden="true" />
                  {t('actions.delete')}
                </Button>
              ) : null}
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="text"
                  className="px-4"
                  disabled={saving}
                  onClick={requestClose}
                >
                  {t('actions.cancel')}
                </Button>
                <Button
                  type="submit"
                  className="px-5"
                  disabled={saving}
                  aria-busy={saving || undefined}
                >
                  {saving ? (
                    <LoaderCircle
                      data-icon="inline-start"
                      className="size-3.5 motion-safe:animate-spin"
                      aria-hidden="true"
                    />
                  ) : null}
                  {t('actions.save')}
                </Button>
              </div>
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
              variant="text"
              className="px-4"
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
              className="px-4"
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
            <Button
              type="button"
              variant="text"
              className="px-4"
              onClick={() => setConfirmDeleteOpen(false)}
            >
              {t('actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="px-5"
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
