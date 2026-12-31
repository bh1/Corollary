/**
 * Annual real (inflation-adjusted) total returns for the S&P 500, 1872–2025 — reinvested
 * dividends, deflated by CPI. Derived from Robert Shiller's "Irrational Exuberance" dataset
 * (ie_data.xls, https://shillerdata.com/), a monthly series of nominal price/dividend/
 * earnings/CPI data running from January 1871. Each year's return is the December-to-
 * December change in Shiller's own "Real Total Return Price" column — his cumulative
 * real-price-plus-reinvested-dividends index — so no reinvestment or CPI-deflation logic is
 * reproduced here; only the year-over-year ratio is taken. 1871 itself has no prior
 * December to compare against, so the series starts at 1872. Not officially licensed —
 * Shiller's data is offered for free download with no registration or license agreement,
 * and is treated here as freely redistributable factual/historical data, attributed
 * accordingly. Update by re-downloading ie_data.xls and re-deriving this array; there is no
 * programmatic refresh.
 */
export const SHILLER_START_YEAR = 1872

export const SHILLER_ANNUAL_REAL_RETURNS: readonly number[] = [
  0.10616, -0.010287, 0.167723, 0.086582, -0.102079, 0.107733, 0.303507, 0.259735, 0.265932, 0.00779,
  0.04533, 0.048587, -0.030649, 0.286549, 0.187214, -0.080868, 0.021136, 0.145386, -0.109263, 0.290903,
  0.048392, -0.088649, 0.101466, 0.020363, 0.034965, 0.172193, 0.217873, -0.058318, 0.234861, 0.146667,
  -0.017699, -0.093537, 0.256941, 0.198372, 0.014606, -0.279448, 0.405334, 0.07779, -0.001294, 0.081423,
  0.007934, -0.119895, -0.042538, 0.331516, -0.032425, -0.36656, 0.047939, 0.049415, -0.206147, 0.291406,
  0.302895, 0.010928, 0.261498, 0.248249, 0.152771, 0.389265, 0.397451, -0.04763, -0.188213, -0.357939,
  -0.008597, 0.532473, -0.042508, 0.427543, 0.338113, -0.338207, 0.259838, 0.020103, -0.103056, -0.188043,
  0.074542, 0.233534, 0.173212, 0.351036, -0.230403, -0.040014, 0.037672, 0.189352, 0.207114, 0.196206,
  0.170383, 0.002378, 0.491646, 0.344496, 0.032306, -0.122037, 0.353956, 0.119781, -0.017713, 0.292277,
  -0.109088, 0.20212, 0.154556, 0.104189, -0.113987, 0.173721, 0.100093, -0.16825, -0.027309, 0.100582,
  0.178633, -0.235169, -0.342121, 0.290887, 0.168353, -0.121895, -0.010978, 0.04295, 0.157423, -0.10486,
  0.148077, 0.186718, 0.007438, 0.265505, 0.227713, -0.043467, 0.13768, 0.244282, -0.079696, 0.184401,
  0.122496, 0.070191, -0.021603, 0.349931, 0.195896, 0.295658, 0.235017, 0.1838, -0.088419, -0.141528,
  -0.220391, 0.200075, 0.09259, 0.035486, 0.114354, 0.021447, -0.392883, 0.265853, 0.123359, -0.008332,
  0.148004, 0.277957, 0.149935, 0.012989, 0.094605, 0.184146, -0.036612, 0.233346, 0.169065, 0.19829,
  -0.201396, 0.177453, 0.263767, 0.124365,
]
