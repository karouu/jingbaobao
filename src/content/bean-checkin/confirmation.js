import { BEAN_POLICY } from '../../shared/policy.js'
import { parseBeanNumber } from './number.js'

export function createConfirmationStore({ window, now = Date.now }) {
  const CONFIRMATION_STORAGE_KEY = BEAN_POLICY.confirmationKey
  const CONFIRMATION_TTL = BEAN_POLICY.confirmationTtlMs
  function clearInitialRead() {
    try { window.sessionStorage.removeItem(BEAN_POLICY.initialReadKey) } catch { /* Best effort. */ }
  }

  function readInitialRead(runToken = null) {
    try {
      const data = JSON.parse(window.sessionStorage.getItem(BEAN_POLICY.initialReadKey))
      if (!data) return null
      const phaseStartedAt = Number(data.phaseStartedAt)
      if (!Number.isFinite(phaseStartedAt) || phaseStartedAt <= 0 || phaseStartedAt > now() ||
        now() - phaseStartedAt > CONFIRMATION_TTL ||
        (runToken != null && Number(data.runToken) !== Number(runToken))) {
        clearInitialRead()
        return null
      }
      return { ...data, phaseStartedAt, reloads: Math.max(0, Number(data.reloads) || 0) }
    } catch { return null }
  }

  function saveInitialRead(data) {
    try {
      window.sessionStorage.setItem(BEAN_POLICY.initialReadKey, JSON.stringify(data))
      return true
    } catch { return false }
  }
  function readPendingConfirmation(expectedRunToken = null) {
    try {
      const raw = window.sessionStorage.getItem(CONFIRMATION_STORAGE_KEY)
      if (!raw) return null
      const data = JSON.parse(raw)
      const beforeBalance = parseBeanNumber(data.beforeBalance)
      const startedAt = Number(data.startedAt)
      const confirmationStartedAt = Number(data.confirmationStartedAt ?? startedAt)
      const runToken = Number(data.runToken) > 0 ? Number(data.runToken) : null
      if (beforeBalance === null || !Number.isFinite(startedAt) || startedAt <= 0 || startedAt > now() ||
        !Number.isFinite(confirmationStartedAt) || confirmationStartedAt < startedAt || confirmationStartedAt > now() ||
        now() - confirmationStartedAt > CONFIRMATION_TTL ||
        (expectedRunToken != null && runToken !== Number(expectedRunToken))) {
        window.sessionStorage.removeItem(CONFIRMATION_STORAGE_KEY)
        return null
      }
      const clickAttempts = Math.max(0, Number(data.clickAttempts) || 0)
      const confirmationReloads = Math.max(0, Number(data.confirmationReloads) || 0)
      return { beforeBalance, startedAt, clickAttempts, confirmationStartedAt, confirmationReloads, runToken }
    } catch (error) {
      return null
    }
  }

  function savePendingConfirmation(beforeBalance, startedAt, clickAttempts, confirmation = {}) {
    try {
      window.sessionStorage.setItem(CONFIRMATION_STORAGE_KEY, JSON.stringify({
        beforeBalance,
        startedAt,
        clickAttempts,
        runToken: confirmation.runToken ?? null,
        confirmationStartedAt: Number(confirmation.confirmationStartedAt) || now(),
        confirmationReloads: Number(confirmation.confirmationReloads) || 0
      }))
      return true
    } catch (error) {
      return false
    }
  }

  function clearPendingConfirmation() {
    try {
      window.sessionStorage.removeItem(CONFIRMATION_STORAGE_KEY)
    } catch (error) {
      // The task tab is temporary; there is nothing else to clean up.
    }
  }

  // Only the matching run can supply a baseline. A real click takes
  // precedence over first-page recovery metadata if both survived navigation.
  function restoreRun(expectedToken) {
    const pendingConfirmation = readPendingConfirmation(expectedToken)
    const initialRead = pendingConfirmation ? null : readInitialRead(expectedToken)
    const token = Number(expectedToken ?? pendingConfirmation?.runToken ?? initialRead?.runToken)
    const runToken = Number.isFinite(token) && token > 0 ? token : null
    const pageOpenedAt = now()
    const started = Number(pendingConfirmation?.startedAt ?? initialRead?.startedAt ?? runToken)
    const startedAt = Number.isFinite(started) && started > 0 ? Math.min(started, pageOpenedAt) : pageOpenedAt
    // Window creation/navigation never spends a new phase's DOM-read budget.
    // Recovery navigations, in contrast, retain the earlier phase deadline.
    const phaseStartedAt = pendingConfirmation?.confirmationStartedAt ?? initialRead?.phaseStartedAt ?? pageOpenedAt
    return { pendingConfirmation, initialRead, runToken, startedAt, pageOpenedAt, phaseStartedAt }
  }

  return {
    restoreRun, savePendingConfirmation, clearPendingConfirmation, saveInitialRead, clearInitialRead
  }
}
