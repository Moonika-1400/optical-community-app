import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native';
import { api } from '../api';
import {
  appendUniqueResults,
  buildDirectoryQuery,
  createDirectoryGate,
  nextPageState,
  shouldLoadMore
} from '../directory-pagination';
import { Avatar, Button, Card, EmptyState, ErrorState, PickerField, SectionLabel } from '../ui';
import { colors, fonts, radius, spacing } from '../theme';

function personLine(person) {
  return [person.workplaceLabel, person.city, person.state].filter(Boolean).join(' · ');
}

function PersonRow({ person, onPress }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Open ${person.name}`}>
      <Card style={styles.row}>
        <Avatar user={person} size={48} />
        <View style={styles.rowBody}>
          <Text style={styles.name} numberOfLines={1}>
            {person.name}
          </Text>
          <Text style={styles.profession} numberOfLines={1}>
            {person.professionLabel || person.role}
          </Text>
          {person.qualifications && person.qualifications.length ? (
            <Text style={styles.line} numberOfLines={2}>
              {person.qualifications.join(', ')}
            </Text>
          ) : null}
          {person.organizationName ? (
            <Text style={styles.line} numberOfLines={1}>
              {person.organizationName}
            </Text>
          ) : null}
          {personLine(person) ? (
            <Text style={styles.place} numberOfLines={1}>
              {personLine(person)}
            </Text>
          ) : null}
        </View>
      </Card>
    </Pressable>
  );
}

// Professionals directory with server-side search and filters.
export default function DirectoryScreen({ onOpenProfile }) {
  const [options, setOptions] = useState(null);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({});
  const [draft, setDraft] = useState({});
  const [showFilters, setShowFilters] = useState(false);
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const gateRef = useRef(null);
  if (!gateRef.current) gateRef.current = createDirectoryGate();
  const gate = gateRef.current;

  useEffect(() => {
    api('/api/registration/options')
      .then(setOptions)
      .catch(() => setOptions({ professions: [], workplaceTypes: [], states: [] }));
  }, []);

  const load = useCallback(
    async (nextFilters = filters, nextSearch = search, nextOffset = 0, append = false, isRefresh = false) => {
      const requestId = gate.beginRequest();
      const isStale = () => !gate.isCurrent(requestId);
      if (!append) {
        setLoadingMore(false);
        if (!isRefresh) setLoading(true);
      }
      let finalize = true;
      setError('');
      const query = buildDirectoryQuery(nextFilters, nextSearch, nextOffset);
      try {
        const data = await api(`/api/directory?${query}`);
        if (isStale()) {
          finalize = false;
          return false;
        }
        const page = data.results || [];
        setResults((prev) => (append ? appendUniqueResults(prev, page) : page));
        const next = nextPageState(append ? nextOffset : 0, page.length, data.total);
        setOffset(next.offset);
        setTotal(next.total);
        setHasMore(next.hasMore);
        return true;
      } catch (loadError) {
        if (isStale()) {
          finalize = false;
          return false;
        }
        setError(loadError.message);
        return false;
      } finally {
        if (finalize && !append) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [filters, search, gate]
  );

  const loadMore = useCallback(async () => {
    if (
      !shouldLoadMore({
        loadingMore,
        hasMore,
        refreshing,
        loading,
        reloadPending: gate.isReloadPending()
      })
    ) {
      return;
    }
    const loadMoreGeneration = gate.currentRequest() + 1;
    setLoadingMore(true);
    try {
      const applied = await load(filters, search, offset, true);
      if (!applied) return;
    } finally {
      if (gate.currentRequest() === loadMoreGeneration) setLoadingMore(false);
    }
  }, [loadingMore, hasMore, refreshing, loading, filters, search, offset, load, gate]);

  useEffect(() => {
    gate.setReloadPending(true);
    setHasMore(false);
    setOffset(0);
    setLoadingMore(false);
    const timer = setTimeout(() => {
      gate.setReloadPending(false);
      load(filters, search, 0, false);
    }, search ? 350 : 0);
    return () => clearTimeout(timer);
  }, [filters, search, load, gate]);

  const professionChoices = useMemo(
    () => (options ? options.professions.map((p) => ({ value: p.id, label: p.label })) : []),
    [options]
  );
  const workplaceChoices = useMemo(
    () => (options ? options.workplaceTypes.map((w) => ({ value: w.id, label: w.label })) : []),
    [options]
  );
  const stateChoices = useMemo(
    () => (options ? options.states.map((s) => ({ value: s, label: s })) : []),
    [options]
  );
  const qualificationChoices = useMemo(() => {
    if (!options || !draft.profession) return [];
    const profession = options.professions.find((p) => p.id === draft.profession);
    if (!profession || profession.manual) return [];
    return (profession.qualifications || []).map((q) => ({ value: q, label: q }));
  }, [options, draft.profession]);

  const activeCount = Object.values(filters).filter(Boolean).length;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text style={styles.title}>Professionals</Text>
        <Pressable
          onPress={() => {
            setDraft(filters);
            setShowFilters((value) => !value);
          }}
          accessibilityRole="button"
          style={[styles.filterButton, activeCount ? styles.filterButtonOn : null]}
        >
          <Text style={[styles.filterLabel, activeCount ? styles.filterLabelOn : null]}>
            Filters{activeCount ? ` · ${activeCount}` : ''}
          </Text>
        </Pressable>
      </View>

      <View style={styles.searchWrap}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, city or district"
          placeholderTextColor={colors.mutedLight}
          style={styles.searchInput}
          returnKeyType="search"
          autoCorrect={false}
        />
      </View>

      {showFilters ? (
        <ScrollView style={styles.filterPanel} keyboardShouldPersistTaps="handled">
          <PickerField
            label="Profession"
            value={draft.profession}
            options={professionChoices}
            onChange={(value) => setDraft((prev) => ({ ...prev, profession: value, qualification: '' }))}
            placeholder="Any profession"
          />
          {qualificationChoices.length ? (
            <PickerField
              label="Qualification"
              value={draft.qualification}
              options={qualificationChoices}
              onChange={(value) => setDraft((prev) => ({ ...prev, qualification: value }))}
              placeholder="Any qualification"
            />
          ) : null}
          <PickerField
            label="Workplace type"
            value={draft.workplaceType}
            options={workplaceChoices}
            onChange={(value) => setDraft((prev) => ({ ...prev, workplaceType: value }))}
            placeholder="Any workplace"
          />
          <PickerField
            label="State"
            value={draft.state}
            options={stateChoices}
            onChange={(value) => setDraft((prev) => ({ ...prev, state: value }))}
            placeholder="Any state"
          />
          <View style={styles.filterActions}>
            <Button
              label="Clear"
              variant="secondary"
              compact
              onPress={() => {
                setDraft({});
                setFilters({});
                setShowFilters(false);
              }}
              style={{ flex: 1 }}
            />
            <Button
              label="Apply filters"
              compact
              onPress={() => {
                setFilters(draft);
                setShowFilters(false);
              }}
              style={{ flex: 1.4 }}
            />
          </View>
        </ScrollView>
      ) : null}

      {loading && results.length === 0 ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.blue} />
        </View>
      ) : error && results.length === 0 ? (
        <ErrorState message={error} onRetry={() => load(filters, search, 0, false)} />
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => String(item.id)}
          renderItem={({ item }) => (
            <PersonRow person={item} onPress={() => onOpenProfile(item.id)} />
          )}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          ListFooterComponent={
            results.length ? (
              <View style={styles.footer}>
                {error ? <Text style={styles.footerError}>{error}</Text> : null}
                {hasMore ? (
                  <Button
                    label={loadingMore ? 'Loading...' : error ? 'Retry' : 'Load more'}
                    variant="secondary"
                    onPress={loadMore}
                    disabled={loadingMore || loading}
                  />
                ) : error ? (
                  <Button
                    label="Retry"
                    variant="secondary"
                    onPress={() => load(filters, search, 0, false)}
                    disabled={loading}
                  />
                ) : null}
              </View>
            ) : null
          }
          ListHeaderComponent={
            results.length ? (
              <View style={styles.listHeader}>
                <SectionLabel>{`${total} ${total === 1 ? 'PROFESSIONAL' : 'PROFESSIONALS'}`}</SectionLabel>
                {loading ? <ActivityIndicator size="small" color={colors.blue} /> : null}
              </View>
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              icon="✦"
              title="No professionals found"
              text="Try a different name, or clear the filters."
              action={
                activeCount ? (
                  <Button
                    label="Clear filters"
                    variant="secondary"
                    onPress={() => {
                      setDraft({});
                      setFilters({});
                      setSearch('');
                    }}
                    style={{ marginTop: spacing.md }}
                  />
                ) : null
              }
            />
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load(filters, search, 0, false, true);
              }}
              tintColor={colors.blue}
              colors={[colors.blue]}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    backgroundColor: colors.white
  },
  title: {
    color: colors.navy,
    fontFamily: fonts.display,
    fontSize: 20,
    fontWeight: '700'
  },
  filterButton: {
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: colors.white
  },
  filterButtonOn: {
    backgroundColor: colors.blue,
    borderColor: colors.blue
  },
  filterLabel: {
    color: colors.ink,
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700'
  },
  filterLabelOn: {
    color: colors.white
  },
  searchWrap: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderColor: colors.line
  },
  searchInput: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    color: colors.ink,
    fontFamily: fonts.body,
    fontSize: 14,
    backgroundColor: colors.bg
  },
  filterPanel: {
    maxHeight: '66%',
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md
  },
  filterActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md
  },
  list: {
    padding: spacing.md,
    paddingBottom: spacing.xxl
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  footer: {
    paddingVertical: spacing.md,
    alignItems: 'center',
    gap: spacing.sm
  },
  footerError: {
    color: colors.danger,
    fontFamily: fonts.body,
    fontSize: 12,
    textAlign: 'center'
  },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.sm
  },
  rowBody: {
    flex: 1
  },
  name: {
    color: colors.navy,
    fontFamily: fonts.display,
    fontSize: 16,
    fontWeight: '700'
  },
  profession: {
    color: colors.blue,
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2
  },
  line: {
    color: colors.ink,
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3
  },
  place: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 12,
    marginTop: 3
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center'
  }
});
