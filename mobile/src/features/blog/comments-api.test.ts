import { toCommentPage } from './comments-api';

jest.mock('@/lib/api', () => ({ blogApi: {} }));

const raw = (id: number) => ({
  id, post_id: 1, author_id: 2, author_name: '가', content: `c${id}`,
  created_at: '2026-12-01', updated_at: '2026-12-01',
});

describe('toCommentPage', () => {
  it('옛 서버 배열 응답은 한 쪽짜리로 감싼다', () => {
    const p = toCommentPage([raw(1), raw(2)], 20);
    expect(p).toMatchObject({ total: 2, page: 1, pageSize: 20, pages: 1 });
    expect(p.items.map((c) => c.id)).toEqual([1, 2]);
    expect(p.items[0]).toMatchObject({ postId: 1, hidden: false, isMine: false });
  });

  it('쪽 응답은 필드를 옮긴다', () => {
    const p = toCommentPage({ items: [raw(3)], total: 41, page: 3, page_size: 20, pages: 3 }, 20);
    expect(p).toMatchObject({ total: 41, page: 3, pageSize: 20, pages: 3 });
    expect(p.items.map((c) => c.id)).toEqual([3]);
  });
});
