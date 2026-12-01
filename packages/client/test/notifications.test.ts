import { describe, expect, it } from 'vitest';
import type { NotificationList } from '@trackt/shared';
import {
  emphasizeTitle,
  groupNotifications,
  markReadInList,
  notificationAge,
  notificationGroup,
  unreadIds,
} from '../src/notifications.js';

const now = new Date(2026, 10, 30, 18, 0);
const local = (day: number, hour = 12, minute = 0) =>
  new Date(2026, 10, day, hour, minute).toISOString();

const list: NotificationList = {
  unread: 2,
  notifications: [
    {
      kind: 'friend_accepted',
      id: 'a',
      at: local(30, 15),
      read: false,
      user: {
        id: '6f1c2b0a-3d4e-4f6a-8b9c-0d1e2f3a4b5c',
        username: 'iris',
        name: 'Iris',
        image: null,
      },
    },
    {
      kind: 'import_failed',
      id: 'b',
      at: local(29),
      read: false,
      source: 'mal',
      sourceLabel: 'MyAnimeList',
      errorKind: null,
    },
    {
      kind: 'import_failed',
      id: 'c',
      at: local(2),
      read: true,
      source: 'mal',
      sourceLabel: 'MyAnimeList',
      errorKind: null,
    },
  ],
};

describe('notificationGroup', () => {
  it('splits today, the six days before, and earlier', () => {
    expect(notificationGroup(local(30, 0, 1), now)).toBe('today');
    expect(notificationGroup(local(29, 23, 59), now)).toBe('week');
    expect(notificationGroup(local(24), now)).toBe('week');
    expect(notificationGroup(local(23), now)).toBe('earlier');
  });

  it('drops empty groups and keeps the order of the list', () => {
    const groups = groupNotifications(list.notifications, now);
    expect(groups.map((group) => [group.group, group.items.map((item) => item.id)])).toEqual([
      ['today', ['a']],
      ['week', ['b']],
      ['earlier', ['c']],
    ]);
  });
});

describe('notificationAge', () => {
  it('counts minutes and hours within the day', () => {
    expect(notificationAge(local(30, 17, 59), now)).toEqual({ unit: 'minutes', count: 1 });
    expect(notificationAge(new Date(now.getTime() - 20_000).toISOString(), now)).toEqual({
      unit: 'now',
    });
    expect(notificationAge(local(30, 15), now)).toEqual({ unit: 'hours', count: 3 });
  });

  it('says yesterday, then a weekday, then a date', () => {
    expect(notificationAge(local(29, 23), now)).toEqual({ unit: 'yesterday' });
    expect(notificationAge(local(26), now).unit).toBe('weekday');
    expect(notificationAge(local(9), now).unit).toBe('date');
  });
});

describe('read state', () => {
  it('marks ids read and recounts', () => {
    const next = markReadInList(list, ['a', 'missing']);
    expect(next.unread).toBe(1);
    expect(next.notifications.find((item) => item.id === 'a')!.read).toBe(true);
    expect(unreadIds(next)).toEqual(['b']);
  });

  it('has nothing unread before the list loads', () => {
    expect(unreadIds(undefined)).toEqual([]);
  });
});

describe('emphasizeTitle', () => {
  it('bolds the work where the headline names it, keeping its casing', () => {
    expect(emphasizeTitle('Renewal for NEON HARBOR announced', 'Neon Harbor')).toEqual({
      pre: 'Renewal for ',
      strong: 'NEON HARBOR',
      post: ' announced',
    });
  });

  it('leads with the work when the headline does not name it', () => {
    expect(emphasizeTitle('Season 2 premieres January 9', 'Ashfall Chronicle')).toEqual({
      pre: '',
      strong: 'Ashfall Chronicle',
      post: ': Season 2 premieres January 9',
    });
  });
});
