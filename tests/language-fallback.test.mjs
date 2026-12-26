import { test } from 'node:test'
import assert from 'node:assert/strict'
import { policyModeLabel } from '../ui/app-policy.mjs'
import { capsuleStrings } from '../ui/capsule.mjs'
import { stateLabels } from '../ui/companion.mjs'
import { mountQuickActionsCapsule } from '../ui/quick-actions.mjs'

// Only the toolbar chrome: the starter actions themselves are still Chinese.
function quickActionsText(language) {
  const element = () => ({
    children: [],
    dataset: {},
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value
    },
    append(child) {
      this.children.push(child)
    },
    replaceChildren() {
      this.children = []
    },
  })
  const root = { ...element(), ownerDocument: { getElementById: () => null, createElement: element } }
  mountQuickActionsCapsule(root, { onOpenManager() {} }).update({ language })
  const bar = root.children[0]
  return [bar.attributes['aria-label'], ...bar.children.map((child) => child.textContent)].join(' ')
}

const surfaces = (language) =>
  JSON.stringify([
    capsuleStrings(language),
    stateLabels(language),
    quickActionsText(language),
    ['allow', 'observe-only', 'exclude'].map((mode) => policyModeLabel(mode, language)),
  ])

for (const language of ['en', 'es-419', 'pt', 'pt-BR']) {
  test(`no Chinese interface text in ${language}`, () => {
    assert.deepEqual(surfaces(language).match(/\p{Script=Han}+/gu), null)
  })
}

test('Chinese keeps its own text', () => {
  for (const text of [
    capsuleStrings('zh-CN').idle,
    stateLabels('zh').states.idle,
    quickActionsText('zh'),
    policyModeLabel('allow', 'zh'),
  ])
    assert.match(text, /\p{Script=Han}/u)
})
