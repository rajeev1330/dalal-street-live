// Stocks the app tracks and scores. Yahoo Finance uses the ".NS" suffix for NSE.
// Edit this list freely; a symbol Yahoo doesn't recognise is skipped and logged.
export const STOCKS = [
  ['ADANIENT', 'Adani Enterprises', 'Metals & Mining'], ['ADANIPORTS', 'Adani Ports', 'Services'],
  ['APOLLOHOSP', 'Apollo Hospitals', 'Healthcare'], ['ASIANPAINT', 'Asian Paints', 'Consumer'],
  ['AXISBANK', 'Axis Bank', 'Banks'], ['BAJAJ-AUTO', 'Bajaj Auto', 'Auto'],
  ['BAJFINANCE', 'Bajaj Finance', 'Financials'], ['BAJAJFINSV', 'Bajaj Finserv', 'Financials'],
  ['BEL', 'Bharat Electronics', 'Capital Goods'], ['BHARTIARTL', 'Bharti Airtel', 'Telecom'],
  ['CIPLA', 'Cipla', 'Pharma'], ['COALINDIA', 'Coal India', 'Energy'],
  ['DRREDDY', "Dr Reddy's", 'Pharma'], ['EICHERMOT', 'Eicher Motors', 'Auto'],
  ['ETERNAL', 'Eternal (Zomato)', 'Consumer Services'], ['GRASIM', 'Grasim', 'Cement'],
  ['HCLTECH', 'HCL Technologies', 'IT'], ['HDFCBANK', 'HDFC Bank', 'Banks'],
  ['HDFCLIFE', 'HDFC Life', 'Financials'], ['HINDALCO', 'Hindalco', 'Metals & Mining'],
  ['HINDUNILVR', 'Hindustan Unilever', 'FMCG'], ['ICICIBANK', 'ICICI Bank', 'Banks'],
  ['INDIGO', 'InterGlobe Aviation', 'Services'], ['INFY', 'Infosys', 'IT'],
  ['ITC', 'ITC', 'FMCG'], ['JIOFIN', 'Jio Financial', 'Financials'],
  ['JSWSTEEL', 'JSW Steel', 'Metals & Mining'], ['KOTAKBANK', 'Kotak Mahindra Bank', 'Banks'],
  ['LT', 'Larsen & Toubro', 'Capital Goods'], ['M&M', 'Mahindra & Mahindra', 'Auto'],
  ['MARUTI', 'Maruti Suzuki', 'Auto'], ['MAXHEALTH', 'Max Healthcare', 'Healthcare'],
  ['NESTLEIND', 'Nestle India', 'FMCG'], ['NTPC', 'NTPC', 'Power'],
  ['ONGC', 'ONGC', 'Energy'], ['POWERGRID', 'Power Grid', 'Power'],
  ['RELIANCE', 'Reliance Industries', 'Energy'], ['SBILIFE', 'SBI Life', 'Financials'],
  ['SBIN', 'State Bank of India', 'Banks'], ['SHRIRAMFIN', 'Shriram Finance', 'Financials'],
  ['SUNPHARMA', 'Sun Pharma', 'Pharma'], ['TATACONSUM', 'Tata Consumer', 'FMCG'],
  ['TMPV', 'Tata Motors PV', 'Auto'], ['TATASTEEL', 'Tata Steel', 'Metals & Mining'],
  ['TCS', 'TCS', 'IT'], ['TECHM', 'Tech Mahindra', 'IT'],
  ['TITAN', 'Titan', 'Consumer'], ['TRENT', 'Trent', 'Consumer'],
  ['ULTRACEMCO', 'UltraTech Cement', 'Cement'], ['WIPRO', 'Wipro', 'IT'],
].map(([sym, name, sector]) => ({ sym, yahoo: `${sym}.NS`, name, sector }));

// Indices and macro tickers shown on the overview.
export const INDICES = [
  { key: 'nifty', yahoo: '^NSEI', name: 'Nifty 50' },
  { key: 'sensex', yahoo: '^BSESN', name: 'Sensex' },
  { key: 'bank', yahoo: '^NSEBANK', name: 'Nifty Bank' },
  { key: 'mid', yahoo: '^NSEMDCP50', name: 'Nifty Midcap 50' },
  { key: 'vix', yahoo: '^INDIAVIX', name: 'India VIX' },
];

export const SECTORS = [
  { yahoo: '^CNXIT', name: 'IT' }, { yahoo: '^CNXAUTO', name: 'Auto' },
  { yahoo: '^CNXPHARMA', name: 'Pharma' }, { yahoo: '^CNXFMCG', name: 'FMCG' },
  { yahoo: '^CNXMETAL', name: 'Metal' }, { yahoo: '^CNXREALTY', name: 'Realty' },
  { yahoo: '^CNXENERGY', name: 'Energy' }, { yahoo: '^CNXPSUBANK', name: 'PSU Bank' },
  { yahoo: '^CNXMEDIA', name: 'Media' }, { yahoo: '^CNXINFRA', name: 'Infra' },
  { yahoo: '^NSEBANK', name: 'Bank' }, { yahoo: '^CNXFIN', name: 'Financials' },
];

export const MACRO = [
  { yahoo: 'INR=X', name: 'USD / INR', unit: '₹' },
  { yahoo: 'BZ=F', name: 'Brent crude', unit: '$' },
  { yahoo: 'GC=F', name: 'Gold (COMEX)', unit: '$' },
];
