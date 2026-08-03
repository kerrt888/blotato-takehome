import type { HttpClient, HttpResponse } from './http.js';

/** Stands in for X so the API can be run and tested without credentials. */
export function createFakeXHttpClient(): HttpClient {
  let nextId = 900_000;

  const users = [
    { id: 'u_1', name: 'Dana Reyes', username: 'danareyes', profile_image_url: null },
    { id: 'u_2', name: 'Sam Okoro', username: 'samokoro', profile_image_url: null },
  ];

  const pages: Record<string, HttpResponse['body']> = {
    first: {
      data: [
        {
          id: '1001',
          text: 'This is exactly the workflow I was missing. Does it support scheduling threads?',
          author_id: 'u_1',
          created_at: '2026-07-30T09:12:00.000Z',
          conversation_id: '5000',
          public_metrics: { like_count: 12, reply_count: 1 },
          referenced_tweets: [{ type: 'replied_to', id: '5000' }],
        },
        {
          id: '1002',
          text: 'Second this, thread support would be huge.',
          author_id: 'u_2',
          created_at: '2026-07-30T09:31:00.000Z',
          conversation_id: '5000',
          public_metrics: { like_count: 3, reply_count: 0 },
          referenced_tweets: [{ type: 'replied_to', id: '1001' }],
        },
      ],
      includes: { users },
      meta: { next_token: 'page-2' },
    },
    'page-2': {
      data: [
        {
          id: '1003',
          text: 'Signed up this morning. The API docs are clean.',
          author_id: 'u_1',
          created_at: '2026-07-30T11:02:00.000Z',
          conversation_id: '5000',
          public_metrics: { like_count: 1, reply_count: 0 },
          referenced_tweets: [{ type: 'replied_to', id: '5000' }],
        },
      ],
      includes: { users },
      meta: {},
    },
  };

  return {
    async send(request) {
      if (request.method === 'GET' && request.url.includes('/tweets/search/recent')) {
        const token = new URL(request.url).searchParams.get('pagination_token') ?? 'first';
        return { status: 200, headers: {}, body: pages[token] ?? { data: [], meta: {} } };
      }

      if (request.method === 'POST' && request.url.endsWith('/tweets')) {
        const body = request.body as { text: string };
        return { status: 201, headers: {}, body: { data: { id: String(nextId++), text: body.text } } };
      }

      return { status: 404, headers: {}, body: { title: 'Not Found' } };
    },
  };
}
