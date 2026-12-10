import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native';
import { api, assetUrl, timeAgo } from '../api';
import { Avatar, Button, Card, EmptyState, ErrorState, styles as ui } from '../ui';
import { colors, fonts, radius, shadow, spacing } from '../theme';

function PostCard({ post, onLike, onComments, busy }) {
  return (
    <Card style={styles.postCard}>
      <View style={styles.postHead}>
        <Avatar user={post.author} size={44} />
        <View style={styles.postHeadText}>
          <Text style={styles.postAuthor} numberOfLines={1}>
            {post.author.name}
          </Text>
          <Text style={styles.postMeta} numberOfLines={2}>
            {post.author.headline || post.author.roleLabel}
          </Text>
          <Text style={styles.postTime}>{timeAgo(post.createdAt)}</Text>
        </View>
      </View>

      {post.content ? <Text style={styles.postContent}>{post.content}</Text> : null}

      {post.imagePath ? (
        <Image
          source={{ uri: assetUrl(post.imagePath) }}
          style={styles.postImage}
          resizeMode="cover"
        />
      ) : null}

      {post.likeCount > 0 || post.commentCount > 0 ? (
        <View style={styles.countsRow}>
          <Text style={styles.countsText}>
            {post.likeCount > 0
              ? `${post.likeCount} ${post.likeCount === 1 ? 'like' : 'likes'}`
              : ''}
          </Text>
          <Text style={styles.countsText}>
            {post.commentCount > 0
              ? `${post.commentCount} ${post.commentCount === 1 ? 'comment' : 'comments'}`
              : ''}
          </Text>
        </View>
      ) : null}

      <View style={styles.actionsRow}>
        <Pressable
          onPress={() => onLike(post)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={post.likedByMe ? 'Unlike post' : 'Like post'}
          style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
        >
          <Text style={[styles.actionIcon, post.likedByMe && styles.actionIconActive]}>
            {post.likedByMe ? '♥' : '♡'}
          </Text>
          <Text style={[styles.actionLabel, post.likedByMe && styles.actionLabelActive]}>
            Like
          </Text>
        </Pressable>

        <Pressable
          onPress={() => onComments(post)}
          accessibilityRole="button"
          accessibilityLabel="Open comments"
          style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
        >
          <Text style={styles.actionIcon}>💬</Text>
          <Text style={styles.actionLabel}>Comment</Text>
        </Pressable>
      </View>
    </Card>
  );
}

export default function FeedScreen({ user, onLogout, onOpenWebsite }) {
  const [posts, setPosts] = useState([]);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [composer, setComposer] = useState('');
  const [posting, setPosting] = useState(false);
  const [busyLikes, setBusyLikes] = useState({});
  const [commentsFor, setCommentsFor] = useState(null);
  const [comments, setComments] = useState([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentError, setCommentError] = useState('');
  const [sendingComment, setSendingComment] = useState(false);

  const load = useCallback(
    async ({ reset = true, silent = false } = {}) => {
      if (!silent) {
        if (reset) setLoading(posts.length === 0);
        else setLoadingMore(true);
      }
      try {
        const query =
          reset || !nextBefore ? '/api/posts?limit=10' : `/api/posts?limit=10&before=${nextBefore}`;
        const data = await api(query);
        setPosts((prev) => (reset ? data.posts : [...prev, ...data.posts]));
        setNextBefore(data.nextBefore || null);
        setError('');
      } catch (loadError) {
        setError(loadError.message);
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [nextBefore, posts.length]
  );

  useEffect(() => {
    load({ reset: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function like(post) {
    if (busyLikes[post.id]) return;
    setBusyLikes((prev) => ({ ...prev, [post.id]: true }));

    setPosts((prev) =>
      prev.map((item) =>
        item.id === post.id
          ? {
              ...item,
              likedByMe: !item.likedByMe,
              likeCount: item.likeCount + (item.likedByMe ? -1 : 1)
            }
          : item
      )
    );

    try {
      const data = await api(`/api/posts/${post.id}/like`, { method: 'POST', body: {} });
      setPosts((prev) =>
        prev.map((item) =>
          item.id === post.id
            ? { ...item, likedByMe: data.liked, likeCount: data.likeCount }
            : item
        )
      );
    } catch (likeError) {
      setPosts((prev) =>
        prev.map((item) =>
          item.id === post.id
            ? {
                ...item,
                likedByMe: post.likedByMe,
                likeCount: post.likeCount
              }
            : item
        )
      );
      setError(likeError.message);
    } finally {
      setBusyLikes((prev) => {
        const next = { ...prev };
        delete next[post.id];
        return next;
      });
    }
  }

  async function publish() {
    const content = composer.trim();
    if (!content || posting) return;

    setPosting(true);
    try {
      const data = await api('/api/posts', { method: 'POST', body: { content } });
      setPosts((prev) => [data.post, ...prev]);
      setComposer('');
      setError('');
    } catch (postError) {
      setError(postError.message);
    } finally {
      setPosting(false);
    }
  }

  async function openComments(post) {
    setCommentsFor(post);
    setComments([]);
    setCommentText('');
    setCommentError('');
    setCommentsLoading(true);
    try {
      const data = await api(`/api/posts/${post.id}/comments`);
      setComments(data.comments || []);
    } catch (commentsError) {
      setCommentError(commentsError.message);
    } finally {
      setCommentsLoading(false);
    }
  }

  async function sendComment() {
    const content = commentText.trim();
    if (!content || !commentsFor || sendingComment) return;

    setSendingComment(true);
    try {
      const data = await api(`/api/posts/${commentsFor.id}/comments`, {
        method: 'POST',
        body: { content }
      });
      setComments((prev) => [...prev, data.comment]);
      setCommentText('');
      setCommentError('');
      setPosts((prev) =>
        prev.map((item) =>
          item.id === commentsFor.id
            ? { ...item, commentCount: item.commentCount + 1 }
            : item
        )
      );
    } catch (commentFailure) {
      setCommentError(commentFailure.message);
    } finally {
      setSendingComment(false);
    }
  }

  function closeComments() {
    setCommentsFor(null);
    setComments([]);
    setCommentText('');
    setCommentError('');
  }

  const displayName = user.name || 'Member';

  const header = (
    <View>
      <View style={styles.profileCard}>
        <View style={styles.profileTop}>
          <Avatar user={user} size={58} />
          <View style={styles.profileCopy}>
            <Text style={styles.profileName} numberOfLines={1}>
              {displayName}
            </Text>
            <Text style={styles.profileRole}>{user.roleLabel || user.role}</Text>
            {user.headline ? (
              <Text style={styles.profileHeadline} numberOfLines={2}>
                {user.headline}
              </Text>
            ) : user.organizationName ? (
              <Text style={styles.profileHeadline} numberOfLines={1}>
                {user.organizationName}
              </Text>
            ) : null}
          </View>
        </View>
        <View style={styles.profileActions}>
          <Pressable
            onPress={() => onOpenWebsite('/profile')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.profileAction, pressed && styles.actionPressed]}
          >
            <Text style={styles.profileActionLabel}>View profile</Text>
          </Pressable>
          <View style={styles.profileDivider} />
          <Pressable
            onPress={() => onOpenWebsite('/jobs')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.profileAction, pressed && styles.actionPressed]}
          >
            <Text style={styles.profileActionLabel}>Jobs</Text>
          </Pressable>
          <View style={styles.profileDivider} />
          <Pressable
            onPress={onLogout}
            accessibilityRole="button"
            style={({ pressed }) => [styles.profileAction, pressed && styles.actionPressed]}
          >
            <Text style={styles.profileActionLabelMuted}>Log out</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.composer}>
        <View style={styles.composerRow}>
          <Avatar user={user} size={40} />
          <TextInput
            value={composer}
            onChangeText={setComposer}
            placeholder="Start a post"
            placeholderTextColor={colors.mutedLight}
            style={styles.composerInput}
            multiline
            maxLength={3000}
            editable={!posting}
          />
        </View>
        <View style={styles.composerActions}>
          <Button
            label={posting ? 'Posting…' : 'Post'}
            onPress={publish}
            disabled={!composer.trim() || posting}
            loading={posting}
            compact
          />
        </View>
      </View>

      {error ? (
        <Pressable onPress={() => load({ reset: true, silent: true })} style={styles.banner}>
          <Text style={styles.bannerText}>{error} Tap to retry.</Text>
        </Pressable>
      ) : null}

      <Text style={styles.feedLabel}>YOUR FEED</Text>
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.appBar}>
        <View style={styles.brandRow}>
          <View style={styles.brandMark}>
            <View style={styles.lensOuter} />
            <View style={styles.lensInner} />
          </View>
          <Text style={styles.brandText}>
            Optical <Text style={styles.brandTextAlt}>Community</Text>
          </Text>
        </View>
        <Pressable
          onPress={() => onOpenWebsite('/home')}
          accessibilityRole="button"
          accessibilityLabel="Open the full website"
          hitSlop={8}
          style={({ pressed }) => [styles.moreButton, pressed && styles.actionPressed]}
        >
          <Text style={styles.moreLabel}>More</Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.blue} />
          <Text style={styles.loadingText}>Loading your feed…</Text>
        </View>
      ) : !posts.length && error ? (
        <ErrorState message={error} onRetry={() => load({ reset: true })} />
      ) : (
        <FlatList
          data={posts}
          keyExtractor={(item) => String(item.id)}
          renderItem={({ item }) => (
            <PostCard
              post={item}
              onLike={like}
              onComments={openComments}
              busy={Boolean(busyLikes[item.id])}
            />
          )}
          ListHeaderComponent={header}
          ListEmptyComponent={
            <EmptyState
              icon="✦"
              title="Your feed is quiet"
              text="Share your first update with the optical community — a case, a course or a new role."
            />
          }
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator color={colors.blue} style={{ marginVertical: spacing.lg }} />
            ) : nextBefore ? (
              <Button
                label="Load more posts"
                variant="secondary"
                onPress={() => load({ reset: false })}
                style={{ marginHorizontal: spacing.lg, marginVertical: spacing.lg }}
              />
            ) : posts.length ? (
              <Text style={styles.endLabel}>You are all caught up.</Text>
            ) : null
          }
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load({ reset: true, silent: true });
              }}
              tintColor={colors.blue}
              colors={[colors.blue]}
            />
          }
        />
      )}

      <Modal
        visible={Boolean(commentsFor)}
        animationType="slide"
        transparent
        onRequestClose={closeComments}
      >
        <View style={styles.modalBackdrop}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.modalSheetWrap}
          >
            <View style={styles.modalSheet}>
              <View style={styles.modalHead}>
                <Text style={styles.modalTitle}>Comments</Text>
                <Pressable
                  onPress={closeComments}
                  accessibilityRole="button"
                  accessibilityLabel="Close comments"
                  hitSlop={10}
                >
                  <Text style={styles.modalClose}>×</Text>
                </Pressable>
              </View>

              <ScrollView style={styles.commentList} keyboardShouldPersistTaps="handled">
                {commentsLoading ? (
                  <ActivityIndicator color={colors.blue} style={{ marginVertical: spacing.xl }} />
                ) : comments.length === 0 ? (
                  <Text style={styles.commentEmpty}>
                    No comments yet. Start the conversation.
                  </Text>
                ) : (
                  comments.map((comment) => (
                    <View key={String(comment.id)} style={styles.commentRow}>
                      <Avatar user={comment.author} size={34} />
                      <View style={styles.commentBody}>
                        <Text style={styles.commentAuthor}>{comment.author.name}</Text>
                        <Text style={styles.commentText}>{comment.content}</Text>
                        <Text style={styles.commentTime}>{timeAgo(comment.createdAt)}</Text>
                      </View>
                    </View>
                  ))
                )}
              </ScrollView>

              {commentError ? <Text style={styles.commentError}>{commentError}</Text> : null}

              <View style={styles.commentComposer}>
                <TextInput
                  value={commentText}
                  onChangeText={setCommentText}
                  placeholder="Add a comment…"
                  placeholderTextColor={colors.mutedLight}
                  style={styles.commentInput}
                  multiline
                  maxLength={1000}
                  editable={!sendingComment}
                />
                <Button
                  label="Send"
                  onPress={sendComment}
                  compact
                  disabled={!commentText.trim() || sendingComment}
                  loading={sendingComment}
                />
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg
  },
  appBar: {
    backgroundColor: colors.navy,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 10
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  brandMark: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center'
  },
  lensOuter: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2.2,
    borderColor: colors.white
  },
  lensInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.blue
  },
  brandText: {
    color: colors.white,
    fontFamily: fonts.display,
    fontSize: 15,
    fontWeight: '800'
  },
  brandTextAlt: {
    color: '#9dc7ff'
  },
  moreButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)'
  },
  moreLabel: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
    fontFamily: fonts.body
  },
  list: {
    paddingBottom: spacing.xxl
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10
  },
  loadingText: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 13
  },
  profileCard: {
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderColor: colors.line,
    marginBottom: 8
  },
  profileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg
  },
  profileCopy: {
    flex: 1
  },
  profileName: {
    color: colors.navy,
    fontFamily: fonts.display,
    fontSize: 18,
    fontWeight: '700'
  },
  profileRole: {
    color: colors.blue,
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2
  },
  profileHeadline: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3
  },
  profileActions: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderColor: colors.line
  },
  profileAction: {
    flex: 1,
    paddingVertical: 11,
    alignItems: 'center'
  },
  profileActionLabel: {
    color: colors.navy,
    fontSize: 12,
    fontWeight: '700',
    fontFamily: fonts.body
  },
  profileActionLabelMuted: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    fontFamily: fonts.body
  },
  profileDivider: {
    width: 1,
    backgroundColor: colors.line,
    marginVertical: 8
  },
  composer: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    marginHorizontal: spacing.md,
    marginBottom: 8,
    padding: spacing.md,
    ...shadow
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10
  },
  composerInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 140,
    color: colors.ink,
    fontFamily: fonts.body,
    fontSize: 15,
    paddingTop: 8
  },
  composerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: spacing.sm
  },
  banner: {
    backgroundColor: colors.dangerBg,
    marginHorizontal: spacing.md,
    borderRadius: radius.sm,
    padding: spacing.md,
    marginBottom: 8
  },
  bannerText: {
    color: colors.danger,
    fontSize: 12,
    fontFamily: fonts.body
  },
  feedLabel: {
    color: colors.mutedLight,
    fontSize: 10,
    letterSpacing: 1.2,
    fontWeight: '700',
    fontFamily: fonts.display,
    marginHorizontal: spacing.md,
    marginTop: 6,
    marginBottom: 6
  },
  postCard: {
    marginHorizontal: spacing.md,
    marginBottom: 8,
    padding: spacing.md
  },
  postHead: {
    flexDirection: 'row',
    gap: 10
  },
  postHeadText: {
    flex: 1
  },
  postAuthor: {
    color: colors.navy,
    fontFamily: fonts.display,
    fontSize: 15,
    fontWeight: '700'
  },
  postMeta: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 1
  },
  postTime: {
    color: colors.mutedLight,
    fontFamily: fonts.body,
    fontSize: 11,
    marginTop: 2
  },
  postContent: {
    color: colors.ink,
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 21,
    marginTop: spacing.md
  },
  postImage: {
    width: '100%',
    height: 220,
    borderRadius: radius.sm,
    marginTop: spacing.md,
    backgroundColor: colors.sky
  },
  countsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.md
  },
  countsText: {
    color: colors.muted,
    fontSize: 11,
    fontFamily: fonts.body
  },
  actionsRow: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderColor: colors.line,
    marginTop: spacing.md,
    paddingTop: 4
  },
  action: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: radius.sm
  },
  actionPressed: {
    backgroundColor: colors.sky
  },
  actionIcon: {
    fontSize: 15,
    color: colors.muted
  },
  actionIconActive: {
    color: colors.blue
  },
  actionLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    fontFamily: fonts.body
  },
  actionLabelActive: {
    color: colors.blue
  },
  endLabel: {
    textAlign: 'center',
    color: colors.mutedLight,
    fontSize: 12,
    fontFamily: fonts.body,
    paddingVertical: spacing.xl
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(6,23,45,0.45)',
    justifyContent: 'flex-end'
  },
  modalSheetWrap: {
    maxHeight: '82%'
  },
  modalSheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    paddingBottom: spacing.xl
  },
  modalHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md
  },
  modalTitle: {
    color: colors.navy,
    fontFamily: fonts.display,
    fontSize: 18,
    fontWeight: '700'
  },
  modalClose: {
    color: colors.muted,
    fontSize: 24,
    lineHeight: 24
  },
  commentList: {
    maxHeight: 340
  },
  commentEmpty: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: spacing.xl
  },
  commentRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: spacing.md
  },
  commentBody: {
    flex: 1,
    backgroundColor: colors.bg,
    borderRadius: radius.sm,
    padding: 10
  },
  commentAuthor: {
    color: colors.navy,
    fontSize: 12,
    fontWeight: '700',
    fontFamily: fonts.body
  },
  commentText: {
    color: colors.ink,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
    fontFamily: fonts.body
  },
  commentTime: {
    color: colors.mutedLight,
    fontSize: 10,
    marginTop: 3,
    fontFamily: fonts.body
  },
  commentError: {
    color: colors.danger,
    fontSize: 12,
    fontFamily: fonts.body,
    marginBottom: spacing.sm
  },
  commentComposer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    marginTop: spacing.sm
  },
  commentInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 100,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    color: colors.ink,
    fontFamily: fonts.body,
    backgroundColor: colors.white
  }
});
