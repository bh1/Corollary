import { describe, expect, it } from 'vitest'
import { validateFederal } from './validate'

const current = {
  stdDeductionMFJ: 32_200,
  stdDeductionSingle: 16_100,
  stdDeductionAgedAddlMFJ: 1_650,
  stdDeductionAgedAddlSingle: 2_050,
  taxBracketsSingle: [12_400, 50_400, 105_700, 201_775, 256_225, 640_600],
  irs401kLimit: 24_500,
  irs415cLimit: 72_000,
  irsHsaSelfLimit: 4_400,
  irsHsaFamilyLimit: 8_750,
  irs401kCatchupLimit: 8_000,
  irs401kSuperCatchupLimit: 11_250,
  rothPhaseoutSingleLo: 153_000,
  rothPhaseoutSingleHi: 168_000,
  acaFPLBase: 15_650,
  acaCapPcts: [0, 0.021, 0.0314, 0.0419, 0.066, 0.0844, 0.0996, 0],
  irmaaPartBSurcharges: [0, 81.2, 202.9, 324.6, 446.3, 487],
}

describe('validateFederal', () => {
  it('accepts unchanged and ordinary inflation-sized changes', () => {
    expect(validateFederal({ ...current }, current)).toEqual({})
    expect(validateFederal({ stdDeductionMFJ: 33_000, stdDeductionSingle: 16_500, irs401kLimit: 25_000 }, current)).toEqual({})
  })

  it('rejects an implausible year-over-year jump', () => {
    expect(validateFederal({ irs401kLimit: 245_000 }, current).irs401kLimit).toMatch(/outside the plausible/)
    expect(validateFederal({ irs401kLimit: 12_000 }, current).irs401kLimit).toMatch(/outside the plausible/)
  })

  it('rejects a standard deduction pair where MFJ is not twice single', () => {
    expect(validateFederal({ stdDeductionMFJ: 33_000, stdDeductionSingle: 16_000 }, current).stdDeductionMFJ).toMatch(/twice/)
  })

  it('rejects 65+ additional deductions where the unmarried amount is not above the married one', () => {
    expect(validateFederal({ stdDeductionAgedAddlMFJ: 1_700, stdDeductionAgedAddlSingle: 2_100 }, current)).toEqual({})
    expect(validateFederal({ stdDeductionAgedAddlMFJ: 2_050, stdDeductionAgedAddlSingle: 2_050 }, current).stdDeductionAgedAddlSingle).toMatch(/not above/)
  })

  it('rejects brackets that are not ascending or change length', () => {
    expect(validateFederal({ taxBracketsSingle: [12_400, 50_400, 50_400, 201_775, 256_225, 640_600] }, current).taxBracketsSingle).toMatch(/ascending/)
    expect(validateFederal({ taxBracketsSingle: [12_700, 51_000, 108_000] }, current).taxBracketsSingle).toMatch(/expected 6/)
  })

  it('rejects phase-outs whose start is not below the end', () => {
    expect(validateFederal({ rothPhaseoutSingleLo: 170_000 }, current).rothPhaseoutSingleLo).toMatch(/must be below/)
  })

  it('checks relationships against current values when only one side changed', () => {
    expect(validateFederal({ irsHsaFamilyLimit: 4_400 }, current).irsHsaFamilyLimit).toBeDefined()
    expect(validateFederal({ irs415cLimit: 24_000 }, current).irs415cLimit).toBeDefined()
    const close = { ...current, irs401kCatchupLimit: 11_000 }
    expect(validateFederal({ irs401kCatchupLimit: 11_300 }, close).irs401kSuperCatchupLimit).toMatch(/at least/)
  })

  it('holds the ACA applicable percentages to non-decreasing, small moves', () => {
    expect(validateFederal({ acaCapPcts: [0, 0.0215, 0.0323, 0.043, 0.0678, 0.0866, 0.1022, 0] }, current)).toEqual({})
    expect(validateFederal({ acaCapPcts: [0, 0.021, 0.0314, 0.03, 0.066, 0.0844, 0.0996, 0] }, current).acaCapPcts).toMatch(/decrease/)
    expect(validateFederal({ acaCapPcts: [0, 0.021, 0.0314, 0.0419, 0.066, 0.0844, 0.2, 0] }, current).acaCapPcts).toMatch(/0–15%/)
  })

  it('allows a leading $0 surcharge slot to stay zero', () => {
    expect(validateFederal({ irmaaPartBSurcharges: [0, 85, 210, 340, 470, 510] }, current)).toEqual({})
  })
})
