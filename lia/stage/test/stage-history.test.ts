import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createStageHistory } from '../src/main/stage-history.ts'

test('removing one saved message keeps its partner visible and excludes the incomplete turn from context', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-history-remove-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'history.json')
  const route = 'a'.repeat(64)
  const history = createStageHistory(path)
  await history.setEnabled(true)
  await history.append({ route, user: 'Pergunta A', assistant: 'Resposta A', reusable: true })
  const original = await history.get()
  const other = await history.changeConversation('create')
  assert.ok(other)
  await history.setEnabled(true)
  await history.append({ route, user: 'Pergunta B', assistant: 'Resposta B', reusable: true })
  assert.equal(await history.removeMessage(original.activeId, original.revision, 0, 'user'), undefined)

  const returned = await history.changeConversation('select', original.activeId)
  assert.ok(returned)
  const removed = await history.removeMessage(returned.activeId, returned.revision, 0, 'user')
  assert.ok(removed)
  assert.deepEqual(removed.turns, [{ user: '', assistant: 'Resposta A' }])
  assert.notEqual(removed.revision, returned.revision)
  assert.equal(await history.removeMessage(returned.activeId, returned.revision, 0, 'assistant'), undefined)
  const reopened = createStageHistory(path)
  assert.deepEqual(await reopened.recall(route), [])
  assert.deepEqual((await reopened.get()).turns, removed.turns)
  assert.deepEqual((await reopened.changeConversation('select', other.activeId))?.turns,
    [{ user: 'Pergunta B', assistant: 'Resposta B' }])
})

test('stores only valid note references with the answer and removes them with it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-history-sources-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'history.json')
  const route = 'a'.repeat(64)
  const history = createStageHistory(path)
  await history.setEnabled(true)
  const source = { kind: 'project-resume', mode: 'selected', scope: 'project',
    id: '10000000-0000-0000-0000-000000000001', updatedAt: '2026-11-29T10:00:00.000Z' } as const
  const turn = { route, user: 'Pergunta', assistant: 'Resposta', reusable: false }
  await history.append({ ...turn, contextSources: [source] })
  const withText = { ...source, excerpt: 'Trecho privado de teste' }
  await history.append({ ...turn, contextSources: [withText] })
  const reopened = createStageHistory(path)
  const view = await reopened.get()
  assert.deepEqual(view.turns.map(item => item.contextSources), [[source], undefined])
  assert.doesNotMatch(await readFile(path, 'utf8'), /Trecho privado de teste/)
  assert.deepEqual(await reopened.recall(route), [])
  const removed = await reopened.removeMessage(view.activeId, view.revision, 0, 'assistant')
  assert.deepEqual(removed?.turns[0], { user: 'Pergunta', assistant: '' })
  assert.doesNotMatch(await readFile(path, 'utf8'), /contextSources/)
})

test('history is opt-in, bounded, route-scoped and clearable', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-history-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'lia-chat-history.json')
  const route = 'a'.repeat(64)
  const turn = { route, user: 'Oi', assistant: 'Olá', reusable: true }
  const history = createStageHistory(path)
  await history.append(turn)
  assert.equal((await history.get()).enabled, false)
  assert.deepEqual((await history.get()).turns, [])
  await history.setEnabled(true)
  await history.append(turn)
  await history.append({ ...turn, reusable: false, assistant: 'Com nota pessoal' })
  const reopened = createStageHistory(path)
  assert.equal((await reopened.get()).turns.length, 2)
  assert.deepEqual(await reopened.recall(route), [{ user: 'Oi', assistant: 'Olá' }])
  assert.deepEqual(await reopened.recall('b'.repeat(64)), [])
  for (let i = 0; i < 25; i++)
    await reopened.append({ ...turn, user: String(i) })
  assert.equal((await reopened.get()).turns.length, 24)
  assert.equal((await reopened.get()).turns[0]?.user, '1')
  await reopened.clear()
  assert.equal((await reopened.get()).enabled, true)
  assert.deepEqual((await reopened.get()).turns, [])
  await reopened.append(turn)
  await reopened.setEnabled(false)
  assert.equal((await history.get()).enabled, false)
  assert.deepEqual((await history.get()).turns, [])
})

test('migrates existing history and keeps transcript, opt-in and model context separate', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-conversations-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'lia-chat-history.json')
  const turn = { route: 'a'.repeat(64), user: 'Primeira conversa', assistant: 'Olá', reusable: true }
  await writeFile(path, JSON.stringify({ version: 1, enabled: true, turns: [turn] }))
  const history = createStageHistory(path)
  const first = await history.get()
  const second = await history.changeConversation('create')
  assert.ok(second)
  assert.equal(second.enabled, false)
  assert.deepEqual(await history.recall(turn.route), [])
  await history.append({ ...turn, user: 'Sem autorização para guardar' })
  assert.deepEqual((await history.get()).turns, [])
  assert.equal(await history.changeConversation('select', '../foreign'), undefined)
  assert.equal((await createStageHistory(path).get()).activeId, second.activeId)
  const restored = await history.changeConversation('select', first.activeId)
  assert.deepEqual(restored?.turns, first.turns)
  assert.equal(restored?.enabled, true)
  assert.deepEqual(await history.recall(turn.route), first.turns)
  const deleted = await history.changeConversation('delete')
  assert.equal(deleted?.activeId, second.activeId)
  assert.equal(await history.changeConversation('select', first.activeId), undefined)
  for (let i = 1; i < 12; i++)
    assert.ok(await history.changeConversation('create'))
  assert.equal(await history.changeConversation('create'), undefined)
})

test('legacy imports preserve current turns and never become model context', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-history-import-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const history = createStageHistory(join(root, 'lia-chat-history.json'))
  const imported = { user: 'Pergunta anterior', assistant: 'Resposta anterior' }
  const payload = JSON.stringify({
    format: 'chat-sessions-index:v1',
    sessions: {
      obsolete: { meta: { updatedAt: 1 }, messages: [] },
      recent: {
        meta: { updatedAt: 2 },
        messages: [
          { role: 'system', content: 'Private configuration' },
          { role: 'user', content: imported.user },
          { role: 'assistant', content: imported.assistant },
          { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,xx' } }] },
          { role: 'assistant', content: 'Image reply' },
        ],
      },
    },
  })
  assert.deepEqual(await history.importLegacy(payload), [])
  await history.setEnabled(true)
  const recent = { user: 'Agora', assistant: 'Resposta atual' }
  const route = 'b'.repeat(64)
  await history.append({ ...recent, reusable: true, route })
  assert.deepEqual(await history.importLegacy(payload), [imported])
  assert.deepEqual(await history.importLegacy(payload), [])
  assert.deepEqual((await history.get()).turns, [imported, recent])
  assert.deepEqual(await history.recall(route), [recent])
  await assert.rejects(history.importLegacy('{}'))
})

test('a saved draft survives restart with history off and remains private to the active conversation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-draft-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'lia-chat-history.json')
  const history = createStageHistory(path)
  const project = await history.changeConversation('create-project', 'Neblina')
  assert.ok(project)
  const { activeId, revision } = project
  const text = 'Primeira linha.\nSegunda linha.'
  assert.equal(await history.updateDraft(activeId, text), true)
  assert.deepEqual(await history.get(), { ...project, hasDraft: true, revision })
  assert.deepEqual(await history.recall('a'.repeat(64)), [])
  const reopened = createStageHistory(path)
  assert.equal(await reopened.readDraft(activeId), text)
  for (const invalid of ['   ', 'x'.repeat(8001)])
    assert.equal(await reopened.updateDraft(activeId, invalid), false)
  const other = await reopened.changeConversation('create-project', 'Horizonte')
  assert.ok(other)
  assert.equal(other.hasDraft, false)
  assert.equal(await reopened.readDraft(activeId), undefined)
  assert.equal(await reopened.updateDraft(activeId, null), false)
  assert.equal(await reopened.updateDraft(other.activeId, 'Texto separado.'), true)
  await reopened.changeConversation('select', activeId)
  assert.equal(await reopened.readDraft(activeId), text)
  await reopened.setEnabled(true)
  await reopened.setEnabled(false)
  assert.equal(await reopened.readDraft(activeId), text)
  assert.equal(await reopened.updateDraft(activeId, null), true)
  assert.equal(await createStageHistory(path).readDraft(activeId), undefined)
  await reopened.updateDraft(activeId, text)
  await reopened.changeConversation('delete')
  assert.equal(await reopened.changeConversation('select', activeId), undefined)
  await reopened.changeConversation('select', other.activeId)
  assert.equal(await reopened.readDraft(other.activeId), 'Texto separado.')
})
test('points project resumption at the active or last opened conversation across restarts', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lia-stage-resume-targets-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'history.json')
  const history = createStageHistory(file)
  const first = await history.changeConversation('create-project', 'Mesmo nome')
  assert.ok(first)
  const firstContext = await history.memoryContext()
  const newer = await history.changeConversation('create')
  assert.ok(newer)
  await history.changeConversation('select', first.activeId)
  const second = await history.changeConversation('create-project', 'Mesmo nome')
  assert.ok(second)
  const secondContext = await history.memoryContext()
  const reopened = createStageHistory(file)
  assert.deepEqual(await reopened.projectConversations(), [
    { projectId: firstContext.projectId, name: 'Mesmo nome', conversationId: first.activeId, current: false },
    { projectId: secondContext.projectId, name: 'Mesmo nome', conversationId: second.activeId, current: true },
  ])
  await reopened.changeConversation('select', first.activeId)
  await reopened.changeConversation('delete')
  assert.equal((await reopened.projectConversations()).find(item => item.projectId === firstContext.projectId)?.conversationId, newer.activeId)
})

test('lists the context of every remaining conversation and refuses an unreadable history', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-history-contexts-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'history.json')
  const history = createStageHistory(file)
  const plain = await history.memoryContext()
  const project = await history.changeConversation('create-project', 'Casa')
  assert.ok(project)
  const owned = await history.memoryContext()
  assert.deepEqual(await history.memoryContexts(), [
    { conversationId: plain.conversationId, projectId: undefined },
    { conversationId: owned.conversationId, projectId: owned.projectId },
  ])
  await history.changeConversation('delete')
  assert.deepEqual(await history.memoryContexts(), [{ conversationId: plain.conversationId, projectId: undefined }])
  await writeFile(file, '{')
  await assert.rejects(history.memoryContexts())
})

test('hands over only the saved text of the requested conversation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-history-export-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'history.json')
  const history = createStageHistory(file)
  const route = 'b'.repeat(64)
  const { conversationId } = await history.memoryContext()
  assert.deepEqual(await history.savedMessages(conversationId), [])
  const long = 'x'.repeat(9_000)
  const turn = { route, user: 'Pergunta', assistant: long.slice(0, 8_000), assistantRest: long.slice(8_000), reusable: true }
  await writeFile(file, JSON.stringify({ version: 2, activeId: conversationId,
    conversations: [{ id: conversationId, enabled: true, turns: [turn], draft: 'Rascunho que não sai' }] }))
  assert.deepEqual(await history.savedMessages(conversationId), [
    { speaker: 'user', text: 'Pergunta' },
    { speaker: 'assistant', text: long },
  ])
  assert.equal(await history.savedMessages('00000000-0000-0000-0000-000000000000'), undefined)
})

test('keeps a long reply whole on screen while model context and older readers get its start', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-history-long-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'history.json')
  const route = 'a'.repeat(64)
  const history = createStageHistory(path)
  await history.setEnabled(true)
  const long = `${'a'.repeat(7_999)}😊${'b'.repeat(5_000)} fim`
  await history.append({ route, user: 'Escreva muito', assistant: long, reusable: true })
  const reopened = createStageHistory(path)
  assert.equal((await reopened.get()).turns[0]?.assistant, long)
  assert.equal((await reopened.recall(route))[0]?.assistant.length, 8_000)
  assert.equal(JSON.parse(await readFile(path, 'utf8')).conversations[0].turns[0].assistant.length, 8_000)

  await reopened.append({ route, user: 'Mais ainda', assistant: 'c'.repeat(40_000), reusable: true })
  assert.equal((await reopened.get()).turns[1]?.assistant.length, 32_000)

  const view = await reopened.get()
  const removed = await reopened.removeMessage(view.activeId, view.revision, 0, 'assistant')
  assert.deepEqual(removed?.turns[0], { user: 'Escreva muito', assistant: '' })
  assert.doesNotMatch(await readFile(path, 'utf8'), / fim/)
})

test('drops the remainder of a reply that an older version removed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lia-stage-history-rest-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'history.json')
  const turn = { route: 'a'.repeat(64), user: 'Oi', assistant: '', assistantRest: 'sobra apagada', reusable: false }
  await writeFile(path, JSON.stringify({ version: 2, activeId: 'initial', conversations: [{ id: 'initial', enabled: true, turns: [turn] }] }))
  const history = createStageHistory(path)
  assert.deepEqual((await history.get()).turns, [{ user: 'Oi', assistant: '' }])
  await history.updateDraft('initial', 'rascunho')
  assert.doesNotMatch(await readFile(path, 'utf8'), /sobra apagada/)
})
