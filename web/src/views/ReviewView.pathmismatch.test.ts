import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ReviewView from './ReviewView.vue'
import * as client from '@/api/client'
import type { Book } from '@/api/types'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof client>()),
  listPendingReview: vi.fn(),
}))

const global = { stubs: { RouterLink: { template: '<a><slot /></a>' } } }

const held: Book = {
  id: 7,
  title: "The Dragon's Path",
  author: 'Daniel Abraham',
  cover_url: '/books/7/cover',
  review_state: 'pending',
  review_flags: ['path_mismatch'],
}

describe('ReviewView path_mismatch label (LYCM-161)', () => {
  it('shows a human label, not the flag code', async () => {
    vi.mocked(client.listPendingReview).mockResolvedValue([held])

    const wrapper = mount(ReviewView, { global })
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain("Doesn't match folder")
    expect(text).not.toContain('path_mismatch')
  })
})
