// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import { Sidebar } from './Sidebar'

afterEach(cleanup)

const button = (props: { setupInProgress?: boolean; setupComplete?: boolean }) => {
  render(<Sidebar activeTab="dashboard" onNav={() => {}} onStartHere={() => {}} {...props} />)
  return document.querySelector('.sidebar-cta') as HTMLElement
}

describe('Sidebar setup button', () => {
  it.each([
    [{}, 'Start here', '✦ Start Here ✦'],
    [{ setupInProgress: true }, 'Resume setup', '✦ Resume Setup ✦'],
    [{ setupComplete: true }, 'Revise setup', 'Revise setup'],
  ])('%j reads %s, with the visible text to match', (props, name, text) => {
    const el = button(props)
    expect(el.textContent).toBe(text)
    expect(screen.getByRole('button', { name })).toBe(el)
  })

  it('keeps its gold look once there is a plan', () => {
    expect(button({ setupComplete: true }).className).toBe('sidebar-cta')
  })
})
