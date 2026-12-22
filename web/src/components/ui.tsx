import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { useI18n } from '../i18n'
import type { UiMessage } from '../lib/kratos'
import { Mark } from './Aperture'

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

type ButtonProps = ComponentPropsWithoutRef<'button'> & {
  tone?: 'primary' | 'quiet' | 'danger'
  busy?: boolean
}

export function Button({ tone = 'primary', busy = false, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={cx('button', `button-${tone}`, className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy && <Mark size={18} turning />}
      {children}
    </button>
  )
}

type NoticeTone = 'info' | 'error' | 'success'

/** Feedback next to the thing it is about. Errors interrupt, the rest waits. */
export function Notice({ tone = 'info', children }: { tone?: NoticeTone; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cx(
        'flex gap-3 rounded-lg border px-4 py-3 text-sm leading-relaxed',
        tone === 'error' && 'border-bad bg-[var(--bad-wash)] text-bad',
        tone === 'info' && 'border-line bg-[var(--note-wash)] text-ink',
        tone === 'success' && 'border-good text-good',
      )}
    >
      <svg viewBox="0 0 20 20" className="mt-[0.2em] size-4 flex-none" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        {tone === 'success' ? (
          <path d="m4 10.5 4 4 8-9" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <>
            <circle cx="10" cy="10" r="8" />
            <path d={tone === 'error' ? 'M10 5.5v5.5M10 14v.5' : 'M10 9v5.5M10 5.5V6'} strokeLinecap="round" />
          </>
        )}
      </svg>
      <div className="min-w-0 [overflow-wrap:anywhere]">{children}</div>
    </div>
  )
}

export function Messages({ messages }: { messages: UiMessage[] }) {
  const { message } = useI18n()
  return messages.map((m, i) => (
    <Notice key={`${m.id}-${i}`} tone={m.type}>
      {message(m)}
    </Notice>
  ))
}

type FieldProps = Omit<ComponentPropsWithoutRef<'input'>, 'id'> & {
  label: string
  hint?: ReactNode
  error?: string | null | undefined
  optional?: boolean
  aside?: ReactNode
  mono?: boolean
  ref?: Ref<HTMLInputElement>
}

export function Field({ label, hint, error, optional, aside, mono, className, children, ...input }: FieldProps) {
  const id = useId()
  const { t } = useI18n()
  const described = cx(Boolean(hint) && `${id}-hint`, error && `${id}-error`)
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="font-semibold">
          {label}
          {optional && <span className="font-normal text-muted"> ({t('common.optional')})</span>}
        </label>
        {aside}
      </div>
      <div className="relative">
        <input
          id={id}
          className={cx('input', mono && 'font-mono')}
          aria-invalid={error ? true : undefined}
          aria-describedby={described || undefined}
          {...input}
        />
        {children}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm font-semibold text-bad">
          {error}
        </p>
      )}
    </div>
  )
}

export function PasswordField(props: Omit<FieldProps, 'type' | 'children'>) {
  const [visible, setVisible] = useState(false)
  const { t } = useI18n()
  return (
    <Field {...props} type={visible ? 'text' : 'password'} spellCheck={false} autoCapitalize="none" style={{ paddingRight: '3.25rem' }}>
      <button
        type="button"
        className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-lg text-muted hover:text-ink"
        aria-label={t(visible ? 'common.hide_password' : 'common.show_password')}
        onClick={() => setVisible(!visible)}
      >
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="m4 4 16 16" />}
        </svg>
      </button>
    </Field>
  )
}

export function SelectField({
  label,
  children,
  className,
  hint,
  ...select
}: Omit<ComponentPropsWithoutRef<'select'>, 'id'> & { label: string; hint?: string }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block font-semibold">
        {label}
      </label>
      <select id={id} className="input" aria-describedby={hint ? `${id}-hint` : undefined} {...select}>
        {children}
      </select>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  )
}

export function TextArea({
  label,
  hint,
  error,
  optional,
  ...area
}: Omit<ComponentPropsWithoutRef<'textarea'>, 'id'> & {
  label: string
  hint?: string
  error?: string | undefined
  optional?: boolean
}) {
  const id = useId()
  const { t } = useI18n()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">
        {label}
        {optional && <span className="font-normal text-muted"> ({t('common.optional')})</span>}
      </label>
      <textarea
        id={id}
        rows={3}
        spellCheck={false}
        className="input font-mono text-sm"
        aria-invalid={error ? true : undefined}
        aria-describedby={cx(hint && `${id}-hint`, error && `${id}-error`) || undefined}
        {...area}
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1 text-sm font-semibold text-bad">
          {error}
        </p>
      )}
    </div>
  )
}

export function Check({
  label,
  hint,
  type = 'checkbox',
  ...input
}: Omit<ComponentPropsWithoutRef<'input'>, 'id'> & { label: ReactNode; hint?: string }) {
  const id = useId()
  return (
    <div className="flex gap-3 py-2">
      <input id={id} type={type} className="check" aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      <div className="min-w-0">
        <label htmlFor={id} className="block py-0.5 leading-snug">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-sm text-muted">
            {hint}
          </p>
        )}
      </div>
    </div>
  )
}

export interface TabItem<T extends string> {
  id: T
  label: string
}

/** Roving-tabindex tabs. The matching panel is `TabPanel` with the same ids. */
export function Tabs<T extends string>({
  items,
  current,
  onChange,
  label,
  idBase,
  disabled = false,
}: {
  items: TabItem<T>[]
  current: T
  onChange: (id: T) => void
  label: string
  idBase: string
  disabled?: boolean
}) {
  const list = useRef<HTMLDivElement>(null)

  function onKeyDown(event: KeyboardEvent) {
    const index = items.findIndex((item) => item.id === current)
    const last = items.length - 1
    const target = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key]
    const item = target === undefined ? undefined : items[target]
    if (!item || disabled) return
    event.preventDefault()
    onChange(item.id)
    list.current?.querySelector<HTMLElement>(`#${idBase}-tab-${item.id}`)?.focus()
  }

  return (
    <div ref={list} role="tablist" aria-label={label} className="flex border-b border-line">
      {items.map((item) => {
        const selected = item.id === current
        return (
          <button
            key={item.id}
            id={`${idBase}-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={selected ? `${idBase}-panel-${item.id}` : undefined}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(item.id)}
            onKeyDown={onKeyDown}
            className={cx(
              '-mb-px min-h-11 border-b-2 px-1 py-2 font-semibold not-first:ml-6',
              selected ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

export function TabPanel({ idBase, id, children, className }: { idBase: string; id: string; children: ReactNode; className?: string }) {
  return (
    <div role="tabpanel" id={`${idBase}-panel-${id}`} aria-labelledby={`${idBase}-tab-${id}`} className={className}>
      {children}
    </div>
  )
}

/**
 * Native modal dialog: the browser traps focus and restores it on close.
 * With `locked`, Escape and clicks outside do nothing.
 */
export function Dialog({
  title,
  onClose,
  children,
  variant = 'modal',
  locked = false,
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  variant?: 'modal' | 'drawer'
  locked?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const { t } = useI18n()

  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    if (element && !element.open) element.showModal()
    return () => {
      element?.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  return (
    // Escape is handled through `cancel`; the backdrop click is an extra for pointers.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={dialog}
      className={variant}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        if (!locked) onClose()
      }}
      onKeyDown={(event) => {
        // Chromium closes on a second Escape without a cancelable event.
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        if (!locked) onClose()
      }}
      onClick={(event) => {
        if (event.target === dialog.current && !locked) onClose()
      }}
    >
      <div className={cx(variant === 'drawer' && 'flex min-h-full flex-col p-[clamp(1.25rem,5vw,2.25rem)]')}>
        <div className="flex items-start justify-between gap-4">
          <h2 id={id} className="text-3xl leading-tight [overflow-wrap:anywhere]">
            {title}
          </h2>
          {!locked && (
            <button
              type="button"
              className="-mt-1.5 -mr-2 grid size-11 flex-none place-items-center rounded-lg text-muted hover:bg-inset hover:text-ink"
              aria-label={t('common.close')}
              onClick={onClose}
            >
              <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="m5 5 10 10M15 5 5 15" />
              </svg>
            </button>
          )}
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function ConfirmDialog({
  title,
  body,
  action,
  typed,
  onConfirm,
  onClose,
}: {
  title: ReactNode
  body: ReactNode
  action: string
  /** The person must type this text before the button works. */
  typed?: string
  onConfirm: () => Promise<void> | void
  onClose: () => void
}) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = typed === undefined || text.trim() === typed
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        className="mt-3 space-y-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (!ready || busy) return
          setBusy(true)
          void Promise.resolve(onConfirm()).finally(() => setBusy(false))
        }}
      >
        <p className="text-muted">{body}</p>
        {typed !== undefined && (
          <Field
            label={t('users.delete_confirm', { text: typed })}
            value={text}
            onChange={(event) => setText(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            mono
          />
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button tone="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" tone="danger" disabled={!ready} busy={busy}>
            {action}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { t } = useI18n()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
  }
  return (
    <>
      <Button tone="quiet" onClick={() => void copy()}>
        {state === 'copied' ? t('common.copied') : (label ?? t('common.copy'))}
      </Button>
      <span role="status" className={state === 'failed' ? 'text-sm text-bad' : 'sr-only'}>
        {state === 'copied' && t('common.copied')}
        {state === 'failed' && t('common.copy_failed')}
      </span>
    </>
  )
}

/** A secret-ish value to read or copy: ids, links, keys. */
export function CopyValue({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-1.5 font-semibold">{label}</p>
      <div className="flex flex-wrap items-center gap-3">
        <code className="min-w-0 flex-1 basis-56 rounded-lg bg-inset px-3.5 py-2.5 font-mono text-sm break-all select-all">
          {value}
        </code>
        <CopyButton text={value} />
      </div>
    </div>
  )
}

/** Free-form short values: scopes and app tags. */
export function TagField({
  label,
  hint,
  values,
  onChange,
  mono = false,
  disabled = false,
}: {
  label: string
  hint: string
  values: string[]
  onChange: (values: string[]) => void
  mono?: boolean
  disabled?: boolean
}) {
  const id = useId()
  const { t } = useI18n()
  const [draft, setDraft] = useState('')

  function commit(text = draft) {
    const next = text.split(/[\s,]+/).filter((v) => v && !values.includes(v))
    if (next.length) onChange([...values, ...new Set(next)])
    setDraft('')
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">
        {label}
      </label>
      {values.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2">
          {values.map((value) => (
            <li key={value} className="flex max-w-full items-center rounded-lg border border-line bg-inset pl-3">
              <span className={cx('min-w-0 break-all', mono ? 'font-mono text-sm' : 'name text-lg')}>{value}</span>
              <button
                type="button"
                disabled={disabled}
                className="grid size-11 flex-none place-items-center rounded-lg text-muted hover:text-bad"
                aria-label={t('common.remove_item', { name: value })}
                onClick={() => onChange(values.filter((v) => v !== value))}
              >
                <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="m5 5 10 10M15 5 5 15" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        className={cx('input', mono && 'font-mono')}
        value={draft}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-describedby={`${id}-hint`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => commit()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && draft.trim()) {
            event.preventDefault()
            commit()
          }
        }}
      />
      <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">
        {hint}
      </p>
    </div>
  )
}

export function Loading() {
  const { t } = useI18n()
  return (
    <div role="status" className="grid min-h-48 place-items-center">
      <Mark size={40} turning />
      <span className="sr-only">{t('common.loading')}</span>
    </div>
  )
}
