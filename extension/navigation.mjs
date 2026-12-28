/**
 * Stage-10 Navigation Engine (shared by Human UI & Agent MCP):
 * 1. Direct Navigation (URL jump via browser tabs API) when target has an independent URL.
 * 2. Deterministic Fast-Forward (cached read-only selector sequence + click() + MutationObserver)
 *    for SPA / no-URL / strong-state / Referer-checked intranet views.
 */

const UNSAFE_SELECTOR_RE = /(?:^|[\s.#\[,:="'_-])(?:submit|delete|remove|destroy|drop|reset|logout|log[_-]?out|signout|sign[_-]?out|checkout|purchase|pay|confirm[_-]?order|unlink|revoke)(?:$|[\s.#\],:="'_-])/i
const UNSAFE_ATTR_RE = /type\s*=\s*["']?submit["']?/i
const LOGIN_PATH_RE = /\/(?:login|signin|sign-in|auth|sso|oauth)(?:\/|\?|$)/i

export function isValidHttpUrl(rawUrl) {
  const s = String(rawUrl ?? '').trim()
  if (!/^https?:\/\//i.test(s)) return false
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export function isSafeReadOnlySelector(selector) {
  const s = String(selector ?? '').trim()
  if (!s || s.length > 500) return false
  if (UNSAFE_ATTR_RE.test(s)) return false
  if (UNSAFE_SELECTOR_RE.test(s)) return false
  return true
}

export function normalizeFastForwardSteps(rawSteps) {
  if (!Array.isArray(rawSteps)) return []
  const steps = []
  for (const item of rawSteps.slice(0, 20)) {
    if (typeof item === 'string') {
      const selector = item.trim()
      if (selector) steps.push({ selector })
      continue
    }
    if (item && typeof item === 'object' && typeof item.selector === 'string') {
      const selector = item.selector.trim()
      if (!selector) continue
      const step = { selector }
      if (typeof item.expectSelector === 'string' && item.expectSelector.trim()) {
        step.expectSelector = item.expectSelector.trim()
      }
      if (typeof item.expectText === 'string' && item.expectText.trim()) {
        step.expectText = item.expectText.trim().slice(0, 200)
      }
      if (typeof item.label === 'string' && item.label.trim()) {
        step.label = item.label.trim().slice(0, 120)
      }
      steps.push(step)
    }
  }
  return steps
}

export function validateFastForwardSteps(rawSteps, { allowUnsafe = false } = {}) {
  const steps = normalizeFastForwardSteps(rawSteps)
  if (!steps.length) return { ok: false, error: 'fastForwardSteps is empty', steps: [] }
  if (!allowUnsafe) {
    for (let i = 0; i < steps.length; i++) {
      if (!isSafeReadOnlySelector(steps[i].selector)) {
        return {
          ok: false,
          error: `Blocked potentially non-readonly selector at step ${i}: ${steps[i].selector}`,
          blockedStep: i,
          steps,
        }
      }
    }
  }
  return { ok: true, steps }
}

/**
 * Check whether a direct navigation URL likely bounced back to a login or generic root page.
 */
export function didRedirectUnexpectedly(intendedUrl, actualUrl) {
  if (!isValidHttpUrl(intendedUrl) || !isValidHttpUrl(actualUrl)) return false
  try {
    const want = new URL(intendedUrl)
    const got = new URL(actualUrl)
    if (want.origin === got.origin && want.pathname === got.pathname && want.hash === got.hash) {
      return false
    }
    if (!LOGIN_PATH_RE.test(want.pathname) && LOGIN_PATH_RE.test(got.pathname)) {
      return true
    }
    if (want.pathname.length > 1 && got.pathname === '/' && !want.search && !got.search) {
      return true
    }
    return false
  } catch {
    return false
  }
}

/**
 * Self-contained function meant to run inside the target Chrome tab via chrome.scripting.executeScript.
 * Executes cached selector clicks sequentially using MutationObserver to wait for DOM updates.
 */
export async function executeFastForwardInPage(steps, options = {}) {
  const stepTimeoutMs = Math.max(300, Math.min(10_000, Number(options.stepTimeoutMs) || 3_000))
  const settleMs = Math.max(30, Math.min(1_000, Number(options.settleMs) || 120))

  function waitForElement(selector, timeoutMs) {
    return new Promise(resolve => {
      const existing = document.querySelector(selector)
      if (existing) {
        resolve(existing)
        return
      }
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        observer.disconnect()
        resolve(null)
      }, timeoutMs)
      const observer = new MutationObserver(() => {
        if (settled) return
        const found = document.querySelector(selector)
        if (found) {
          settled = true
          clearTimeout(timer)
          observer.disconnect()
          resolve(found)
        }
      })
      observer.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
      })
    })
  }

  function waitForDomSettle(quietMs, maxMs) {
    return new Promise(resolve => {
      let quietTimer = null
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(quietTimer)
        clearTimeout(maxTimer)
        observer.disconnect()
        resolve()
      }
      const maxTimer = setTimeout(finish, maxMs)
      const resetQuiet = () => {
        clearTimeout(quietTimer)
        quietTimer = setTimeout(finish, quietMs)
      }
      const observer = new MutationObserver(resetQuiet)
      observer.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      })
      resetQuiet()
    })
  }

  const completed = []
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    const el = await waitForElement(step.selector, stepTimeoutMs)
    if (!el) {
      return {
        ok: false,
        completedSteps: completed.length,
        totalSteps: steps.length,
        failedStep: i,
        selector: step.selector,
        finalUrl: location.href,
        finalTitle: document.title || '',
        error: `Selector not found within ${stepTimeoutMs}ms: ${step.selector}`,
      }
    }
    try {
      const control=el.closest('a,button,input,select,textarea,[role="link"],[role="tab"],[role="menuitem"]')??el
      const unsafe=/删除|注销|退出|购买|支付|提交|保存|移除|重置|delete|remove|sign.?out|logout|submit|purchase|checkout|revoke/i
      if(control.matches('input,select,textarea,[download],button:not([type="button"])')||
          !control.matches('a[href],[role="link"],[role="tab"],[role="menuitem"],button[type="button"]')||
          unsafe.test([control.textContent,control.getAttribute('aria-label'),control.getAttribute('href'),control.id].join(' '))||
          (control.matches('a[href]')&&!/^https?:$/.test(control.protocol)))throw Error('禁止执行非导航操作')
      el.scrollIntoView?.({ block: 'center', inline: 'nearest' })
      el.click()
    } catch (err) {
      return {
        ok: false,
        completedSteps: completed.length,
        totalSteps: steps.length,
        failedStep: i,
        selector: step.selector,
        finalUrl: location.href,
        finalTitle: document.title || '',
        error: `Click failed at step ${i}: ${err?.message ?? String(err)}`,
      }
    }
    await waitForDomSettle(settleMs, Math.min(2_000, stepTimeoutMs))
    if (step.expectSelector) {
      const okEl = await waitForElement(step.expectSelector, stepTimeoutMs)
      if (!okEl) {
        return {
          ok: false,
          completedSteps: completed.length,
          totalSteps: steps.length,
          failedStep: i,
          selector: step.selector,
          finalUrl: location.href,
          finalTitle: document.title || '',
          error: `Expected selector not visible after step ${i}: ${step.expectSelector}`,
        }
      }
    }
    if (step.expectText) {
      const bodyText = (document.body?.innerText || '').toLowerCase()
      if (!bodyText.includes(step.expectText.toLowerCase())) {
        return {
          ok: false,
          completedSteps: completed.length,
          totalSteps: steps.length,
          failedStep: i,
          selector: step.selector,
          finalUrl: location.href,
          finalTitle: document.title || '',
          error: `Expected text not found after step ${i}: ${step.expectText}`,
        }
      }
    }
    completed.push(step.selector)
  }

  return {
    ok: true,
    completedSteps: completed.length,
    totalSteps: steps.length,
    finalUrl: location.href,
    finalTitle: document.title || '',
  }
}

async function waitForTabComplete(chromeApi, tabId, timeoutMs = 8_000) {
  if (!chromeApi?.tabs?.get) return null
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const tab = await chromeApi.tabs.get(tabId).catch(() => null)
    if (!tab) return null
    if (tab.status === 'complete' || tab.status == null) return tab
    await new Promise(r => setTimeout(r, 80))
  }
  return chromeApi.tabs.get(tabId).catch(() => null)
}

/**
 * Shared navigator used by both the Chrome extension UI (humans) and MCP server (Agents).
 */
export function createTabNavigator(chromeApi) {
  return async function navigateToTarget(params = {}) {
    const targetUrl = String(params.url ?? '').trim()
    const startUrl = String(params.startUrl ?? '').trim()
    const active = params.active ?? true
    const preferExistingTab = Boolean(params.preferExistingTab ?? (params.tabId != null))
    const requiresFastForward = Boolean(params.requiresFastForward)
    const rawSteps = params.fastForwardSteps ?? []
    const stepValidation = rawSteps.length
      ? validateFastForwardSteps(rawSteps)
      : null

    if (stepValidation && !stepValidation.ok && (requiresFastForward || !isValidHttpUrl(targetUrl))) {
      return {
        ok: false,
        mode: 'fast_forward',
        error: stepValidation.error,
        blockedStep: stepValidation.blockedStep,
      }
    }

    if (!isValidHttpUrl(targetUrl) && !(stepValidation?.ok && isValidHttpUrl(startUrl))) {
      return {
        ok: false,
        error: 'Valid http/https url (or startUrl + fastForwardSteps) is required',
      }
    }

    const openOrUpdate = async (urlToLoad) => {
      if (params.tabId != null && chromeApi.tabs?.update) {
        const tab = await chromeApi.tabs.update(Number(params.tabId), { url: urlToLoad, active })
        const ready = await waitForTabComplete(chromeApi, tab.id)
        return ready || tab
      }
      if (preferExistingTab && chromeApi.tabs?.query && chromeApi.tabs?.update) {
        const [activeTab] = await chromeApi.tabs.query({ active: true, lastFocusedWindow: true })
        if (activeTab?.id != null) {
          const tab = await chromeApi.tabs.update(activeTab.id, { url: urlToLoad, active })
          const ready = await waitForTabComplete(chromeApi, tab.id)
          return ready || tab
        }
      }
      const created = await chromeApi.tabs.create({ url: urlToLoad, active })
      const ready = await waitForTabComplete(chromeApi, created.id)
      return ready || created
    }

    const runFastForwardOnTab = async (tabId, baseUrl) => {
      if (!stepValidation) {
        return { ok: false, mode: 'fast_forward', tabId, finalUrl: baseUrl, error: 'No cached fastForwardSteps available' }
      }
      if (!stepValidation.ok) {
        return { ok: false, mode: 'fast_forward', tabId, finalUrl: baseUrl, error: stepValidation.error, blockedStep: stepValidation.blockedStep }
      }
      const [{ result } = {}] = await chromeApi.scripting.executeScript({
        target: { tabId },
        func: executeFastForwardInPage,
        args: [stepValidation.steps, {
          stepTimeoutMs: params.stepTimeoutMs ?? 3_000,
          settleMs: params.settleMs ?? 120,
        }],
      })
      if (!result) {
        return { ok: false, mode: 'fast_forward', tabId, finalUrl: baseUrl, error: 'Fast-forward script returned no result' }
      }
      return {
        ...result,
        mode: 'fast_forward',
        tabId,
      }
    }

    // Path 1: Explicit fast-forward requested (no independent URL / SPA / strong Referer state)
    if (requiresFastForward || (!isValidHttpUrl(targetUrl) && stepValidation)) {
      if (!stepValidation?.ok) {
        return {
          ok: false,
          mode: 'fast_forward',
          error: stepValidation?.error || 'fastForwardSteps is required for fast-forward navigation',
          blockedStep: stepValidation?.blockedStep,
        }
      }
      const seed = isValidHttpUrl(startUrl) ? startUrl : targetUrl
      const tab = await openOrUpdate(seed)
      return runFastForwardOnTab(tab.id, tab.url || seed)
    }

    // Path 2: Direct Navigation via browser tabs API (default, covers majority of URL-addressable pages)
    const tab = await openOrUpdate(targetUrl)
    const finalUrl = tab?.url || targetUrl
    const redirected = didRedirectUnexpectedly(targetUrl, finalUrl)

    // Fallback to Fast-Forward automatically if direct jump bounced to login/home and cached steps exist
    if (redirected && stepValidation?.ok && isValidHttpUrl(startUrl)) {
      const ffTab = await openOrUpdate(startUrl)
      const ffResult = await runFastForwardOnTab(ffTab.id, ffTab.url || startUrl)
      return {
        ...ffResult,
        fallbackFromDirect: true,
        directRedirectUrl: finalUrl,
      }
    }

    return {
      ok: true,
      mode: 'direct',
      tabId: tab?.id ?? null,
      requestedUrl: targetUrl,
      finalUrl,
      finalTitle: tab?.title ?? '',
      redirectedUnexpectedly: redirected,
    }
  }
}
