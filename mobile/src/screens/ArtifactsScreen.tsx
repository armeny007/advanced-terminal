import { FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import type { MobileTerm } from '../../../src/shared/mobile-protocol'
import type { Artifact } from '../../../src/shared/types'
import { send } from '../link'
import { useStore } from '../store'
import { C } from '../theme'
import type { Routes } from '../routes'

/** возраст: «5 мин», «2 ч», «3 д» */
function age(ts: number): string {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000))
  if (m < 60) return `${m} мин`
  if (m < 60 * 24) return `${Math.round(m / 60)} ч`
  return `${Math.round(m / 60 / 24)} д`
}

function ArtifactCard({
  a,
  termName,
  onOpenTerm
}: {
  a: Artifact
  termName: string
  onOpenTerm: () => void
}): React.JSX.Element {
  return (
    <View style={s.card}>
      <View style={s.head}>
        <Pressable style={{ flex: 1 }} onPress={onOpenTerm} hitSlop={6}>
          <Text style={s.term} numberOfLines={1}>
            {termName}
            <Text style={s.muted}>
              {'  '}
              {age(a.createdAt)}
            </Text>
          </Text>
        </Pressable>
        <Pressable hitSlop={10} onPress={() => send({ t: 'artifactRemove', id: a.id })}>
          <Text style={s.dismiss}>✕</Text>
        </Pressable>
      </View>
      {/* ссылка открывается в браузере; файл лежит на Mac — только показываем путь */}
      <Pressable onPress={() => a.url && Linking.openURL(a.url)} disabled={!a.url}>
        <Text style={[s.title, !!a.url && s.link]}>
          {a.url ? '🔗 ' : '📄 '}
          {a.title}
        </Text>
      </Pressable>
      <Text style={s.target} numberOfLines={2} selectable>
        {a.url ?? a.path}
      </Text>
      {!!a.note && <Text style={s.note}>{a.note}</Text>}
    </View>
  )
}

/** Артефакты сессий: отчёты и ссылки, новые сверху */
export function ArtifactsScreen({ route, navigation }: NativeStackScreenProps<Routes, 'Artifacts'>): React.JSX.Element {
  const termId = route.params?.termId
  const artifacts = useStore((s) => s.artifacts)
  const terminals = useStore((s) => s.terminals)
  const hostOnline = useStore((s) => s.hostOnline)
  // артефакт показывается у терминала, в котором его сессия сейчас открыта (хост шлёт только такие)
  const termOf = (a: Artifact): MobileTerm | undefined => terminals.find((t) => t.claudeSessionId === a.sessionId)
  const filterTerm = terminals.find((t) => t.id === termId)
  const list = artifacts
    .filter((a) => !filterTerm || a.sessionId === filterTerm.claudeSessionId)
    .sort((a, b) => b.createdAt - a.createdAt)

  return (
    <View style={s.root}>
      {termId && artifacts.length > list.length && (
        <Pressable style={s.showAll} onPress={() => navigation.setParams({ termId: undefined })}>
          <Text style={s.showAllText}>Показать все {artifacts.length}</Text>
        </Pressable>
      )}
      <FlatList
        data={list}
        keyExtractor={(a) => a.id}
        contentContainerStyle={{ padding: 10 }}
        renderItem={({ item: a }) => {
          const term = termOf(a)
          return (
            <ArtifactCard
              a={a}
              termName={term?.name ?? 'терминал удалён'}
              onOpenTerm={() => term && navigation.navigate('Terminal', { termId: term.id })}
            />
          )
        }}
        ListEmptyComponent={<Text style={s.empty}>{hostOnline ? 'Артефактов нет' : 'Ожидание данных с Mac…'}</Text>}
      />
    </View>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  card: {
    backgroundColor: C.surface,
    borderColor: C.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  term: { color: C.accent, fontSize: 13 },
  muted: { color: C.muted, fontSize: 12 },
  dismiss: { color: C.muted, fontSize: 16, paddingHorizontal: 4 },
  title: { color: C.text, fontSize: 16, fontWeight: '600', marginTop: 8 },
  link: { color: C.accent },
  target: { color: C.muted, fontSize: 12, marginTop: 4 },
  note: { color: C.muted, fontSize: 13, lineHeight: 19, marginTop: 6 },
  showAll: { alignItems: 'center', paddingTop: 10 },
  showAllText: { color: C.accent, fontSize: 13 },
  empty: { color: C.muted, textAlign: 'center', marginTop: 60 }
})
