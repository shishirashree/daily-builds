"""Built-in starter rules for Indian bank and UPI statements.

Your own rules are checked first, so anything here can be overridden. Run
`python3 -m spendsort --init-rules my_rules.txt` to get an editable copy.
"""

DEFAULT_RULES = r"""
# ---- money in ----
Salary (in): salary, sal cr, re:\bsal\b, payroll
Interest (in): channel=INTEREST, int pd, interest paid, interest credit, sb interest
Cashback & rewards (in): cashback, cash back, reward, scapia
Dividends (in): dividend, div cr, re:\bdiv\b

# ---- money out ----
Cash withdrawal: channel=ATM, cash wdl, cash withdrawal
EMI & loans (out): emi, loan, bajaj finance, bajaj finserv, home credit, hdb financial, tata capital, re:\bach d\b, re:\bnach\b
Credit card bill (out): credit card, cc payment, cred, card bill, re:\bccbill\b, billdesk cc
Rent & housing (out): rent, nobroker, housing com, maintenance, society
Investments (out): zerodha, groww, upstox, kuvera, mutual fund, re:\bsip\b, indian clearing corp, iccl, nps, ppf, angel one, paytm money, coin by zerodha, smallcase
Insurance (out): insurance, lic, policybazaar, acko, star health, hdfc life, icici pru, digit insurance
Subscriptions: netflix, spotify, hotstar, disney, prime video, amazon prime, youtube, google play, apple com, itunes, sonyliv, zee5, jiocinema, linkedin, chatgpt, openai, notion, adobe
Bills & utilities: electricity, bescom, msedcl, tata power, adani electricity, tneb, kseb, bses, airtel, jio, vodafone, re:\bvi\b, bsnl, broadband, act fibernet, hathway, gas, indane, bharatgas, hp gas, water bill, bbps, recharge, dth, tata play
Food & dining: swiggy, zomato, eatsure, dominos, domino, mcdonalds, kfc, burger king, pizza hut, starbucks, chaayos, cafe, restaurant, hotel, dhaba, bakery, eatclub, box8, faasos, haldiram
Groceries: bigbasket, blinkit, zepto, instamart, dmart, avenue supermarts, jiomart, reliance fresh, reliance retail, more retail, spencers, nature basket, grofers, kirana, milk, dairy, country delight, licious, freshtohome
Transport: uber, ola, rapido, irctc, metro, fastag, petrol, fuel, hpcl, iocl, bpcl, indian oil, shell, redbus, abhibus, namma yatri, blu smart, parking, toll
Travel: makemytrip, goibibo, cleartrip, yatra, indigo, air india, vistara, akasa, spicejet, oyo, airbnb, booking com, agoda, ixigo
Shopping: amazon, flipkart, myntra, ajio, meesho, nykaa, tata cliq, croma, reliance digital, decathlon, ikea, lenskart, firstcry, snapdeal
Health: apollo, pharmeasy, 1mg, tata 1mg, netmeds, medplus, hospital, clinic, pharmacy, chemist, medical, practo, diagnostic, thyrocare, lal pathlabs, cult fit, cultfit
Education: school, college, university, tuition, coaching, udemy, coursera, byju, unacademy, vedantu, exam fee, books
Fees & charges (out): charges, chrgs, chg, sms alert, annual fee, penalty, min bal, gst on, dc amc, re:\bamc\b
""".strip() + "\n"
