// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { FieldRow } from './FieldRow'
import { DEF } from '../state/defaults'
import { MAX_LABEL_CHARS } from '../constants/financial'
import { displayValue, parseValue, tryParseValue } from '../format'

afterEach(cleanup)

function setup(key: 'p1LifeExp' | 'p1BirthYear' | 'homeMortgageTerm' | 'p1Salary' | 'p1Name', type?: 'text' | 'dollar') {
  const update = vi.fn()
  const { container } = render(<FieldRow label="Field" fieldKey={key} inputs={{ ...DEF }} update={update} type={type} />)
  const input = container.querySelector('input') as HTMLInputElement
  const commit = (text: string) => {
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: text } })
    fireEvent.blur(input)
  }
  return { update, input, commit }
}

describe('FieldRow note when a typed value is held or refused', () => {
  it('says so when a life expectancy is held to the cap, and still sends the typed value to the store', () => {
    const { update, commit } = setup('p1LifeExp')
    commit('200')
    expect(screen.getByRole('status').textContent).toBe('Held to 120 — the projection covers ages 0 to 120.')
    expect(update).toHaveBeenCalledWith('p1LifeExp', 200)
  })

  it('says a negative amount is held to $0', () => {
    const { update, commit } = setup('p1Salary')
    commit('-90000')
    expect(screen.getByRole('status').textContent).toBe("Held to $0 — this amount can't be negative.")
    expect(update).toHaveBeenCalledWith('p1Salary', -90000)
  })

  it('says so when a mortgage term is held to the cap', () => {
    const { commit } = setup('homeMortgageTerm')
    commit('60')
    expect(screen.getByRole('status').textContent).toContain('Held to 50 years')
  })

  it('says a two-digit birth year is not a plausible one', () => {
    const { commit } = setup('p1BirthYear')
    commit('85')
    expect(screen.getByRole('status').textContent).toContain('four-digit year')
  })

  it('shows no note for a value taken as typed, and clears an earlier one', () => {
    const { commit } = setup('p1LifeExp')
    commit('200')
    expect(screen.queryByRole('status')).not.toBeNull()
    commit('95')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows no note for an input with no limit', () => {
    const { commit } = setup('p1Salary', 'dollar')
    commit('5000000000')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('limits a text field to MAX_LABEL_CHARS', () => {
    const { input } = setup('p1Name', 'text')
    expect(input.getAttribute('maxlength')).toBe(String(MAX_LABEL_CHARS))
  })
})

describe('FieldRow commit behaviour', () => {
  it('does not write the store when focus leaves a field that was not edited', () => {
    const { update, input } = setup('p1Salary', 'dollar')
    fireEvent.focus(input)
    fireEvent.blur(input)
    expect(update).not.toHaveBeenCalled()
  })

  it('shows dollar amounts with US separators whatever the machine locale, and reads them back', () => {
    const { input, commit, update } = setup('p1Salary', 'dollar')
    expect(displayValue(50_000, 'dollar')).toBe('50,000')
    commit('1,250,000')
    expect(update).toHaveBeenCalledWith('p1Salary', 1_250_000)
    expect(input).toBeTruthy()
  })

  it('holds a pasted run of digits to a finite number', () => {
    expect(parseValue('9'.repeat(400), 'dollar')).toBe(1e13)
    expect(parseValue('abc', 'dollar')).toBe(0)
  })
})

describe('typed numbers', () => {
  it('reads currency, grouping, parentheses and exponent forms', () => {
    expect(tryParseValue('$1,250,000', 'dollar')).toBe(1_250_000);
    expect(tryParseValue('(1,000)', 'dollar')).toBe(-1000);
    expect(tryParseValue('-$1,200', 'dollar')).toBe(-1200);
    expect(tryParseValue('−$1,200', 'dollar')).toBe(-1200);
    expect(tryParseValue('1e5', 'dollar')).toBe(100_000);
    expect(tryParseValue('12 000', 'dollar')).toBe(12_000);
    expect(tryParseValue('5%', 'pct')).toBeCloseTo(0.05, 10);
    expect(tryParseValue('', 'dollar')).toBe(0);
  });

  it('refuses text that is not a number instead of guessing', () => {
    for (const bad of ['abc', '1.5x', '--5', '-', '12 abc', 'k', '1kk', '1.2mm']) expect(tryParseValue(bad, 'dollar')).toBeNull();
    expect(parseValue('abc', 'dollar')).toBe(0);
  });

  it('reads k and m after a dollar amount, in either case, and nowhere else', () => {
    expect(tryParseValue('250k', 'dollar')).toBe(250_000);
    expect(tryParseValue('$1.2M', 'dollar')).toBe(1_200_000);
    expect(tryParseValue('$ 1.1 m', 'dollar')).toBe(1_100_000);
    expect(tryParseValue('1,200K', 'dollar')).toBe(1_200_000);
    expect(tryParseValue('(5k)', 'dollar')).toBe(-5000);
    expect(tryParseValue('5k', 'pct')).toBeNull();
    expect(tryParseValue('65k', 'num')).toBeNull();
  });

  it('refuses a comma that reads as a decimal point, and still reads one that groups digits', () => {
    for (const bad of ['1.234,56', '1.234.567,89', '1,5', '12,34', '$1 234,56', '1,2k']) expect(tryParseValue(bad, 'dollar'), bad).toBeNull();
    expect(tryParseValue('5,5', 'pct')).toBeNull();
    expect(tryParseValue('1,234.56', 'dollar')).toBe(1234.56);
    expect(tryParseValue('1,234', 'dollar')).toBe(1234);
    // A digit added to or taken from a grouped number leaves the commas out of place.
    expect(tryParseValue('75,0000', 'dollar')).toBe(750_000);
    expect(tryParseValue('1,234,56', 'dollar')).toBe(123_456);
  });

  it('keeps the previous value and says so when a field gets unreadable text', () => {
    const { update, commit } = setup('p1Salary', 'dollar');
    commit('1.5x');
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('previous value was kept');
  });
});

describe('accessible names', () => {
  it('ties the label to the input so assistive tech and getByLabelText can find it', () => {
    render(<FieldRow label="Salary" fieldKey="p1Salary" inputs={{ ...DEF }} update={vi.fn()} type="dollar" />);
    expect(screen.getByLabelText('Salary')).toBeTruthy();
  });
});

describe('FieldRow units and empty placeholder', () => {
  it('shows the per-year unit inside the input and a placeholder instead of 0', () => {
    const update = vi.fn()
    const { container } = render(
      <FieldRow label="Salary cap" fieldKey="p1SalaryCap" type="dollar" per="yr" empty="No cap" inputs={{ ...DEF, p1SalaryCap: 0 }} update={update} />,
    )
    const input = container.querySelector('input') as HTMLInputElement
    expect(input.value).toBe('')
    expect(input.placeholder).toBe('No cap')
    expect(screen.getByText('/yr')).toBeTruthy()
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '150000' } })
    fireEvent.blur(input)
    expect(update).toHaveBeenCalledWith('p1SalaryCap', 150000)
  })

  it('clearing the box stores 0', () => {
    const update = vi.fn()
    const { container } = render(
      <FieldRow label="Salary cap" fieldKey="p1SalaryCap" type="dollar" empty="No cap" inputs={{ ...DEF, p1SalaryCap: 100 }} update={update} />,
    )
    const input = container.querySelector('input') as HTMLInputElement
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    expect(update).toHaveBeenCalledWith('p1SalaryCap', 0)
  })
})
