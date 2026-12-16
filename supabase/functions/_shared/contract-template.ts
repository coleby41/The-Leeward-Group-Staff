export const TEMPLATE_REVISION = "November 19, 2026";

// deno-lint-ignore no-explicit-any
export const CONTRACT_TEMPLATE: any[] = [
 {
  "k": "p",
  "r": [
   [
    "LEEWARD CONSTRUCTION, LLC",
    "b"
   ]
  ],
  "a": "c",
  "size": 14,
  "after": 24
 },
 {
  "k": "p",
  "r": [
   [
    "SUBCONTRACTOR AGREEMENT",
    "b"
   ]
  ],
  "a": "c",
  "size": 13,
  "after": 14
 },
 {
  "k": "p",
  "r": [
   [
    "THIS AGREEMENT,",
    "b"
   ],
   [
    " made and executed in duplicate this ",
    ""
   ],
   {
    "slot": "agree_day",
    "w": 52
   },
   [
    " day of ",
    ""
   ],
   {
    "slot": "agree_month",
    "w": 80
   },
   [
    ", 20",
    ""
   ],
   {
    "slot": "agree_year",
    "w": 26
   },
   [
    " by and between",
    ""
   ]
  ],
  "a": "j",
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "Leeward Construction, LLC",
    "bu"
   ],
   [
    " (hereinafter referred to as \"General Contractor\"), the first party, and ",
    ""
   ],
   {
    "f": "SUB_NAME",
    "s": "bu"
   },
   [
    " (hereinafter referred to as the \"Subcontractor\"), the second party.",
    ""
   ]
  ],
  "a": "j",
  "after": 12
 },
 {
  "k": "p",
  "r": [
   [
    "General Contractor:",
    "b"
   ]
  ],
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Name: ",
    ""
   ],
   [
    "Leeward Construction, LLC",
    "b"
   ]
  ],
  "ind": 0,
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Address: ",
    ""
   ],
   [
    "P.O. Box 3579",
    "b"
   ]
  ],
  "ind": 0,
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "City: ",
    ""
   ],
   [
    "Wilmington",
    "b"
   ]
  ],
  "ind": 0,
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "State: ",
    ""
   ],
   [
    "North Carolina",
    "b"
   ]
  ],
  "ind": 0,
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Zip Code: ",
    ""
   ],
   [
    "28406",
    "b"
   ]
  ],
  "ind": 0,
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "NC Unlimited License #: ",
    ""
   ],
   [
    "105510",
    "b"
   ]
  ],
  "ind": 0,
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Subcontractor:",
    "b"
   ]
  ],
  "before": 12,
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Name: ",
    ""
   ],
   {
    "f": "SUB_NAME",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Address: ",
    ""
   ]
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Street: ",
    ""
   ],
   {
    "f": "SUB_STREET",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "City: ",
    ""
   ],
   {
    "f": "SUB_CITY",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "State: ",
    ""
   ],
   {
    "f": "SUB_STATE",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Zip Code: ",
    ""
   ],
   {
    "f": "SUB_ZIP",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "SSN/FID#: ",
    ""
   ],
   {
    "f": "SUB_TAXID",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Work Phone: ",
    ""
   ],
   {
    "f": "SUB_WORK_PHONE",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Mobile Phone: ",
    ""
   ],
   {
    "f": "SUB_MOBILE_PHONE",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Point of Contact: ",
    ""
   ],
   {
    "f": "SUB_POC",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "Email: ",
    ""
   ],
   {
    "f": "SUB_EMAIL",
    "s": "b"
   }
  ],
  "after": 0
 },
 {
  "k": "break"
 },
 {
  "k": "p",
  "r": [
   [
    "WITNESSETH:",
    "b"
   ]
  ],
  "a": "c",
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "WHEREAS, ",
    "b"
   ],
   [
    "the General Contractor intends to construct and/or make other improvements on ",
    ""
   ],
   [
    "the certain property known as ",
    "b"
   ],
   {
    "f": "PROJECT_NAME",
    "s": "bu"
   },
   [
    " (the “Project”), located in ",
    "b"
   ],
   {
    "f": "PROJECT_LOCATION",
    "s": "bu"
   },
   [
    ", and it is desired and agreed that the Subcontractor shall perform a portion of said construction work, on the terms and conditions, hereinafter stated:",
    ""
   ]
  ],
  "a": "j",
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "NOW, THEREFORE, ",
    "b"
   ],
   [
    "in consideration of the premises and the mutual agreement of the parties hereto, it is stipulated and agreed by and between the parties as follows:",
    ""
   ]
  ],
  "a": "j",
  "after": 8
 },
 {
  "k": "p",
  "r": [
   [
    "SCOPE OF WORK (the “Work”)",
    "b"
   ]
  ],
  "lab": "1.",
  "ind": 18,
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "The Subcontractor agrees that it will perform and will provide all facilities, tools, equipment, demolition, services, labor, supervision, and materials; and perform all operations incidental to and necessary for completion of all",
    "b"
   ]
  ],
  "a": "j",
  "ind": 18,
  "after": 2
 },
 {
  "k": "p",
  "r": [
   {
    "f": "SCOPE",
    "s": "b"
   }
  ],
  "ind": 30,
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "The Building Plans (as further described in paragraph 3. FOR PERFORMANCE BY THE TRADE CONTRACTOR, paragraph C., Bid Plans & Specs) as permitted by the applicable Municipal authority;",
    ""
   ]
  ],
  "lab": "•",
  "ind": 40,
  "labx": 26,
  "a": "j",
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "All applicable ",
    ""
   ],
   [
    " Leeward Construction, LLC ",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "scopes of work specific to this trade and specifications as contained in ",
    ""
   ],
   [
    "Exhibit A",
    "b"
   ],
   [
    "; and",
    ""
   ]
  ],
  "lab": "•",
  "ind": 40,
  "labx": 26,
  "a": "j",
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Any Work required and approved by all applicable Municipal, State and Federal government authorities and/or any instrumentality or governing authority with jurisdiction over the Work including all environmental laws, requirements, permits and regulations including those relative to wetlands, erosion and sediment control, tree preservation and land disturbance.",
    ""
   ]
  ],
  "lab": "•",
  "ind": 40,
  "labx": 26,
  "a": "j",
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "THE WORK SHALL INCLUDE BUT IS NOT LIMITED TO THE FOLLOWING:",
    "b"
   ]
  ],
  "ind": 18,
  "after": 4,
  "before": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Perform all the applicable Work as specified within the aforementioned construction documents.",
    ""
   ]
  ],
  "lab": "A.",
  "ind": 44,
  "labx": 18,
  "a": "j",
  "after": 3,
  "hb": false
 },
 {
  "k": "p",
  "r": [
   [
    "Subcontractor acknowledges that General Contractor does not have the capacity to provide Subcontractor with a quantity take off of materials in accordance with the Plans & Specs (described herein) (the “Takeoff”) required for the Work set forth in this Agreement; therefore, Subcontractor agrees to perform the Takeoff and to supply same as an exhibit to this Agreement, in a form and with content acceptable to General Contractor.",
    ""
   ]
  ],
  "lab": "B.",
  "ind": 44,
  "labx": 18,
  "a": "j",
  "after": 3
 },
 {
  "k": "p",
  "r": [
   [
    "Subcontractor shall commence Work on-site within ",
    ""
   ],
   [
    "1 week",
    "u"
   ],
   [
    " of notification to proceed and pursue the Work diligently through completion as scheduled by ",
    ""
   ],
   [
    " Leeward Construction, LLC ",
    "bu"
   ],
   [
    ".",
    "b"
   ]
  ],
  "lab": "C.",
  "ind": 44,
  "labx": 18,
  "a": "j",
  "after": 3,
  "hb": false
 },
 {
  "k": "p",
  "r": [
   [
    "It is expressly understood and agreed that nothing herein is intended to, or shall be construed to, grant the Subcontractor the sole or exclusive right to perform the herein described Work, or work of any type, on this or any other project.",
    ""
   ]
  ],
  "lab": "D.",
  "ind": 44,
  "labx": 18,
  "a": "j",
  "after": 3
 },
 {
  "k": "p",
  "r": [
   [
    "Subcontractor shall provide the following submittals ",
    ""
   ],
   [
    "prior to commencing the Work.",
    "bu"
   ]
  ],
  "lab": "E.",
  "ind": 44,
  "labx": 18,
  "a": "j",
  "after": 3,
  "hb": false
 },
 {
  "k": "p",
  "r": [
   [
    "Completed W-9 form;",
    ""
   ]
  ],
  "lab": "1.",
  "ind": 70,
  "labx": 48,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Current Certificate(s) of Insurance, including Riggers Insurance where applicable, providing 30 days advance notice of cancellation;",
    ""
   ]
  ],
  "lab": "2.",
  "ind": 70,
  "labx": 48,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Names and Contact information for all Material Suppliers and Lower-Tier Subcontractors providing material, labor and/or services under this Agreement;",
    ""
   ]
  ],
  "lab": "3.",
  "ind": 70,
  "labx": 48,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Copy of Subcontractor’s license and/or business license (as applicable); and",
    ""
   ]
  ],
  "lab": "4.",
  "ind": 70,
  "labx": 48,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "As applicable, a list of materials, manufacturer, trade and manufacturer warranties and/or shop drawings supplied.",
    ""
   ]
  ],
  "lab": "5.",
  "ind": 70,
  "labx": 48,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "CONTRACT SUM",
    "b"
   ]
  ],
  "lab": "2.",
  "ind": 18,
  "before": 8,
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "The total contract sum is:",
    ""
   ]
  ],
  "ind": 18,
  "after": 4
 },
 {
  "k": "p",
  "r": [
   {
    "f": "SUM_WORDS",
    "s": "b"
   }
  ],
  "ind": 18,
  "after": 0
 },
 {
  "k": "p",
  "r": [
   [
    "(",
    ""
   ],
   {
    "f": "SUM",
    "s": "b"
   },
   [
    ")",
    ""
   ]
  ],
  "ind": 18,
  "after": 8
 },
 {
  "k": "p",
  "r": [
   [
    "Subcontractor strictly warrants the estimates presented to the General Contractor (including (i) the accuracy of the Takeoff in accordance with the Plans & Specs provided as Exhibit C hereto; and (ii) the sufficiency of the Takeoff to complete the Work described herein) and acknowledges that the General Contractor has been induced to this Agreement by Subcontractor by virtue thereof. Any errors resulting in underestimation (including underestimation of the Takeoff) are at the sole risk and expense of Subcontractors and no Change Orders shall be approved or paid by the General Contractor with respect to same.",
    "b"
   ]
  ],
  "a": "j",
  "ind": 18,
  "after": 8
 },
 {
  "k": "p",
  "r": [
   [
    "FOR THE PERFORMANCE BY THE SUBCONTRACTOR",
    "b"
   ]
  ],
  "lab": "3.",
  "ind": 18,
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "In accordance with the terms and conditions hereof the General Contractor agrees to pay the Subcontractor including all taxes and delivery in the following manner:",
    ""
   ]
  ],
  "a": "j",
  "ind": 18,
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Payment:",
    "bu"
   ]
  ],
  "ind": 18,
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Payments will be made in accordance with purchase orders issued by the General Contractor, pursuant to",
    ""
   ],
   [
    " ",
    ""
   ],
   [
    "Exhibit B. ",
    "b"
   ],
   [
    "Purchase orders for a portion of the contract sum will reflect the value of the completed portion less retainage of ",
    ""
   ],
   {
    "f": "RETAINAGE_WORDS",
    "s": ""
   },
   [
    " percent (",
    ""
   ],
   {
    "f": "RETAINAGE",
    "s": ""
   },
   [
    "%) Upon completion of prescribed portions of the Work, the Subcontractor shall promptly apply for payment by the submission of the signed applicable Purchase Order(s) to the General Contractor’s Office for certification of satisfactory completion of the Work. Pending approval and acceptance of the Work by the job Superintendent and all applicable inspecting authorities, and compliance with all requirements, terms and conditions of this agreement, payment for applications received by close of business on the twenty-fifth day of each month, shall be issued by the twenty fifth (25th) of the following month. All payments will be mailed to the Trade Partners Business address on the payment date. ",
    ""
   ],
   [
    "Payment dates falling on weekends or Holidays shall be the next scheduled business",
    "u"
   ],
   [
    " ",
    "u"
   ],
   [
    "day.",
    "u"
   ]
  ],
  "a": "j",
  "ind": 18,
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "Retainage:",
    "u"
   ],
   [
    " Application for payment of Retainage will be made as follows: If the Work is for site development, upon substantial completion of the Work as determined by the General ",
    ""
   ],
   [
    "Contractor and all applicable inspecting authorities; if the Work is for building construction, upon substantial completion of each building as determined by the General Contractor and all applicable inspecting authorities, but only after the issuance of a certificate of occupancy for any such building. Applications for payment of Retainage shall follow the same procedure as progress payments above. Retainage shall not be applicable to materials only Subcontractor agreements.",
    "b"
   ]
  ],
  "a": "j",
  "ind": 18,
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "Lien Waivers",
    "bu"
   ],
   [
    ": All payments will be mailed to the Subcontractor only after receipt of signed lien waivers, known as Exhibit D. Upon request the Subcontractor shall provide additional lien waivers executed by all lower-tier Subcontractors and Vendors who have supplied material, labor and/or services incorporated in the Work.",
    ""
   ]
  ],
  "lab": "A.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Pricing",
    "bu"
   ],
   [
    ": Subcontractors, bids and price proposals, known as Exhibit E, shall remain in force for a minimum of 180 days from date of acceptance, except (i) if General Contractor requests a shorter period of time; or (ii) if a longer period of time is mutually agreed to by the parties. After 180 days, any price increases must be submitted ",
    ""
   ],
   [
    "60 days prior to their effective date",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "in order that they may be fairly evaluated against competitive bids. Purchase orders shall be issued and the Work completed at the price(s) current as of the date of the execution of this Agreement by Subcontractor. The Subcontractor, for the purpose of insurance audits, shall upon request furnish the General Contractor with a written affidavit certifying the portion of his pricing which constitutes materials.",
    ""
   ]
  ],
  "lab": "B.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Plans & Specs/Warranty",
    "bu"
   ],
   [
    ": ",
    "b"
   ],
   [
    "General Contractor has provided and Subcontractor hereby acknowledges receipt of electronic construction drawings for bidding and construction purposes (the “Plans & Specs”). ",
    ""
   ],
   [
    "Subcontractor further acknowledges and warrants that (i) it has performed a thorough review of the Plans & Specs for the Project to ensure accuracy of the Takeoff; (ii) its bid and related Contract Sum is based on its Takeoff from the Plans & Specs (a copy of the cover sheet being attached hereto as Exhibit C); and (iii) its Takeoff shall provide sufficient materials for the completion of the Work described herein.",
    "b"
   ]
  ],
  "lab": "C.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Subordination:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "It is expressly understood and agreed that this Subcontractor Agreement is subject and subordinate to any mortgage or deed of trust now or hereafter placed on the property to secure to an institutional or private lender the payment of a construction or permanent loan or loans made to the Owner thereon. Subcontractor shall, promptly upon request of Contractor, execute and deliver in recordable form (if required), ",
    ""
   ],
   [
    "any instrument of subordination requested by the General Contractor, and Subcontractor hereby constitutes and appoints Contractor as Subcontractor’s attorney-in-fact to execute any such subordination instrument on behalf of Subcontractor.",
    "b"
   ]
  ],
  "lab": "D.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Change Orders",
    "bu"
   ],
   [
    ": ",
    "b"
   ],
   [
    "The job Superintendent is not authorized to institute Change-Orders. ",
    ""
   ],
   [
    "The signature of a Job",
    "u"
   ],
   [
    " ",
    ""
   ],
   [
    "Superintendent may only",
    "u"
   ],
   [
    " ",
    ""
   ],
   [
    "certify that an item of Work has been performed and/or completed in a satisfactory",
    "u"
   ],
   [
    " ",
    ""
   ],
   [
    "manner.",
    "u"
   ],
   [
    " Any changes to the Plans & Spec (including methods, materials, equipment, and/or fixtures), and/or the Work ",
    ""
   ],
   [
    "must be approved",
    "u"
   ],
   [
    " ",
    ""
   ],
   [
    "in writing",
    "u"
   ],
   [
    " by the undersigned (or by his designee as authorized by the undersigned to Subcontractor in writing) by issuing a Change Order, ",
    ""
   ],
   [
    "prior to any Work involving changes beginning",
    "u"
   ],
   [
    ". ",
    ""
   ],
   [
    "NO PAYMENT WILL BE MADE FOR ADDITIONAL WORK NOT APPROVED IN THIS MANNER",
    "b"
   ],
   [
    ". Any changes not ",
    ""
   ],
   [
    "approved in this manner shall result in the work being rejected for payment, back-charges against the Subcontractor, and/or the Subcontractor being required to reverse any unapproved changes made.",
    ""
   ]
  ],
  "lab": "E.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "W-9s: ",
    "b"
   ],
   [
    "As required by the Internal Revenue Service Subcontractor must submit a completed W-9 form, known as Exhibit F, to the Contractor before any payments can be made. If a completed W-9 form is not received, Contractor shall withhold the greater of 31% or such amounts as required by the Internal Revenue Service, from all payments as back-up withholdings.",
    ""
   ]
  ],
  "ind": 40,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Wage & Hour Laws",
    "bu"
   ],
   [
    ": ",
    "b"
   ],
   [
    "Subcontractor acknowledges that it is acquainted with and agrees to abide by all Federal, State and/or Municipal wage and hour regulations and requirements and agrees to indemnify and hold the General Contractor and the Owner(s), and their respective heirs, assigns and employees harmless from any claim, damages, fines or penalties of whatsoever nature resulting from violation thereof. Subcontractor shall be solely responsible for withholding taxes, social security taxes and unemployment taxes on himself and/or his employees.",
    ""
   ]
  ],
  "lab": "F.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Workplace Safety:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "The Subcontractor agrees to maintain a drug and alcohol-free workplace and acknowledges and agrees that it is acquainted with, will abide by, and will instruct its employees in all applicable safety requirements and standards. The Subcontractor further agrees that its employees, agents, material suppliers and",
    ""
   ],
   [
    " ",
    ""
   ],
   [
    "any lower tier Subcontractors providing labor, materials and/or services under this subcontract will comply with all applicable Federal, State, and City safety requirements and regulations, including Federal, State, and City OSHA Regulations. ",
    ""
   ],
   [
    "The Subcontractor designates ",
    "b"
   ],
   {
    "f": "SAFETY_REP",
    "s": "bu"
   },
   [
    " ",
    ""
   ],
   [
    "to be its on-site safety representative and, in so doing, hereby warrants to Leeward Construction, LLC that said designee is competent, trained and certified to perform his/her duties as safety representative in all respects. The Subcontractor agrees to be financially responsible for, and to indemnify and hold the Contractor and Owner(s), and their respective heirs, assigns, and employees harmless from, any claim, damages, fines or penalties of whatsoever nature, resulting from unsafe acts and/or violation of safety provisions or regulations by himself, his employees, agents, material supplier and any lower-tier Subcontractors providing labor, materials and/or services under this subcontract. Violation of drug-free or alcohol-free workplace policy shall constitute a breach of contract resulting in immediate dismissal.",
    ""
   ]
  ],
  "lab": "G.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Purchase Orders:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Purchase Orders and Variance Purchase Orders, if any, issued to the Subcontractor by the General Contractor shall generally describe portions of the Work for payment purposes only and are not intended to restrict and/or limit the scope and/or quantities of the Work required or to be performed thereunder. ",
    ""
   ],
   [
    "PURCHASE ORDERS ISSUED BY THE GENERAL CONTRACTOR AND SIGNED BY THE SUBCONTRACTOR ARE THE ONLY AUTHORIZED BILLING METHOD UNDER THIS AGREEMENT. Neither ",
    "b"
   ],
   [
    "Subcontractor Statements nor invoices shall be accepted as a billing method for payment. ",
    "b"
   ],
   [
    "No Purchase Order or Variance Purchase Order shall be accepted for payment if submitted after 60 (sixty) days from the date of completion of the Work. All Variance Purchase Orders must be requested at the time the Superintendent requests the Work. Variances not requested within 5 business days of completion of the Work will ",
    ""
   ],
   [
    "NOT",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "be approved for payment.",
    ""
   ]
  ],
  "lab": "H.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Underground Utilities:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Prior to commencement of any ground penetrating work, Subcontractor shall take all necessary steps to locate all existing underground lines, features, and utilities and shall exercise diligence to prevent damage thereto",
    ""
   ]
  ],
  "lab": "I.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "GENERAL CONDITIONS",
    "b"
   ]
  ],
  "lab": "4.",
  "ind": 18,
  "before": 4,
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Compliance:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "It is expressly understood that the plans and specifications constitute performance specifications. It shall be the sole responsibility of the Subcontractor to complete the Work described herein in full accord with all applicable codes and any requirements of authorities with jurisdiction over the project. All Work shall be completed in such a manner as to provide a complete, adequate, and operational finished product, free of defects and suitable for its intended purpose. Subcontractor will inspect all Work to ensure compliance with all applicable codes, design specifications, best industry standards and practices, and all phase specification requirements prior to presenting requests for payment. ",
    ""
   ],
   [
    "Handicap features,",
    "u"
   ],
   [
    " ",
    ""
   ],
   [
    "wherever applicable, must comply",
    "u"
   ],
   [
    " ",
    ""
   ],
   [
    "with all Federal, State and Municipal laws and regulations.",
    "u"
   ]
  ],
  "lab": "A.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Materials Delivery & Storage:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Subcontractor shall provide all necessary personnel to accept delivery of and direct the proper storage of his materials. Subcontractor shall be fully and solely responsible for all materials and equipment until installed and accepted by the Inspecting Authorities, the Contractor and/or the Owner. The General Contractor is not liable for any loss, theft, or damage to any materials, equipment, or tools whether in use, delivered to or stored on the project site or surrounding property by the Subcontractor, his material supplier or lower-tier Subcontractors. General Contractor is not responsible for the costs or replacement of any materials supplied and/or installed by Subcontractor if it is lost, stolen, or not accepted by Contractor, Owner, or Inspecting Authorities for any reason.",
    ""
   ]
  ],
  "lab": "B.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Standard of Care:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Subcontractor agrees to exercise all reasonable precautions to avoid causing damage to any existing facilities, materials and/or equipment located on, installed by others on, and/or to Work performed by others on, the job site or surrounding property. Subcontractor further agrees to be financially liable for any damages to persons and/or property caused by himself and/or his employees, agents, material supplier and/or lower-tier Subcontractors providing labor, materials and/or services under this agreement.",
    ""
   ]
  ],
  "lab": "C.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Trash & Debris/Clean Up/Smoking Policy:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "The Subcontractor agrees to regularly collect and properly dispose of all trash and debris resulting from his operations. Trash shall not be allowed to accumulate on the jobsite. The Subcontractor further agrees to remove debris and scrap materials, leaving his Work and the surrounding areas in finished, clean-swept and serviceable condition at the close of each day’s Work. It is expressly understood and agreed that no Purchase Orders will be approved for payment until all cleanup provisions of this agreement are met. Any ongoing violation of the cleanup provisions of over 48 hours by the Subcontractor may, at the General Contractor’s sole discretion, result in a $200.00 per incidence back-charge against the Subcontractor. No eating is permitted within any building at any stage of the Work. Smoking is permitted only within smoking areas designated by the General Contractor. Violation of the eating or smoking ban shall be subject to a $200.00 fine levied in the form of a back-charge at the General Contractor’s sole discretion.",
    ""
   ]
  ],
  "lab": "D.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Warranty:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "All equipment and/or materials incorporated into the Work shall be new, serviceable, warranted, and adequate for their intended use. The Subcontractor shall warrant his workmanship, parts and labor for a period of one (1) year from the date of the completion of the Work set forth in this Agreement, during which time Subcontractor agrees to make all repairs and correct any defects within 24 hours of notification of such defect in an emergency or within 72 hours of notice on a non-emergency basis, with General Contractor determining emergency. The manufacturer's standard warranty on equipment shall be in effect thereafter. Subcontractor shall provide and deliver to the General Contractor a Warranty package on each unit or building, as applicable, inclusive of all manufacturers’ warranties, operating instructions, equipment manuals and Service Contact information related to Work performed under this agreement. All warranty-related Work shall be performed in strict accordance with General Contractor’s and Owner’s guidelines. The Subcontractor shall be responsible for maintenance of his work throughout the term of project and shall repair any and all violations at no additional costs to the Contractor or Owner.",
    ""
   ]
  ],
  "lab": "E.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Parking & Traffic Control:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Subcontractor shall park all vehicles and/or equipment in areas designated. The Subcontractor shall be responsible for keeping all roadways and parking areas free from mud & debris resulting from the performance of his Work. The Subcontractor shall provide all necessary or required traffic control measures during his operations in compliance with all applicable regulations, requirements and codes and shall be responsible for any damage(s) to facilities, roads, buildings, structures, vehicles, equipment and/or persons resulting from the operation of his vehicles and/or equipment and/or the actions of his employees, agents, material supplier, and any lower-tier Subcontractors providing labor, materials, and/or services under this subcontract.",
    ""
   ]
  ],
  "lab": "F.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Subcontractor Information:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Subcontractor agrees to furnish, if requested by the General Contractor, a sworn statement setting forth the names, addresses, telephone numbers, and amounts due or to become due, as well as the amounts previously paid to every lower- tier Subcontractor, individual, firm or corporation furnishing material, performing labor and/or providing services under this Agreement.",
    ""
   ]
  ],
  "lab": "G.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Two-Party Checks:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "General Contractor reserves the right, at its sole option, to make payments under this contract in the form of two-party checks or to directly pay Subcontractor’s material supplier and/or lower-tier Subcontractors and credit same as a payment on Work performed under this agreement.",
    ""
   ]
  ],
  "lab": "H.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Licensing & Permits:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "The Subcontractor agrees that at all times during the course of the Work it will be duly licensed and registered in accordance with all requirements of law and shall submit to General Contractor herewith a copy of its applicable license, known as Exhibit G. The Subcontractor will be responsible for and at its own cost and expense will procure, all permits, inspection fees, testing, licenses, professional services, or other fees required in connection with the Work to be performed under this agreement, and as required by all applicable Municipal, State and Federal Authorities, or any instrumentality with jurisdiction over this project, unless specifically indicated otherwise within this agreement.",
    ""
   ]
  ],
  "lab": "I.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Quality & Quantity Control:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "In such instances where the Subcontractor is furnishing labor-only, the Subcontractor shall monitor material quality and quantity closely, reporting damaged materials and advising the construction Superintendent 48 hours in advance of pending materials shortages or defects which will adversely affect the quality of construction or the construction schedule.",
    ""
   ]
  ],
  "lab": "J.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Standard of Performance:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "The Subcontractor agrees that all Work will be performed and completed in a good, workmanlike manner (including the Takeoff), in strict accordance with the Plans & Specs therefor as approved under standards covering such Work, and in such manner as will be approved by the Owner, General Contractor, Municipal, State and Federal governments, or any instrumentality thereof, whose approval shall be required, and any mortgage lending agency or other entity making loans on the above properties. In the event the Work performed or materials furnished by the Subcontractor do not meet minimum requirements or standards covering such Work (e.g., if the Takeoff is inaccurate), requiring the General Contractor to take corrective action, then the Subcontractor, at its own cost and expense, will promptly cause corrective action to be taken in such manner as to satisfy its obligations hereunder and the General Contractor's obligations.",
    ""
   ]
  ],
  "lab": "K.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Timely Performance:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "The Subcontractor agrees that it will commence the Work promptly upon notice from the General Contractor on such jobs or in such quantities as the General Contractor shall specify, and will perform same with due diligence, in such manner as to coordinate it with and not delay the other portions of the Work required to complete the construction of said improvements, and further agrees that said Work shall be fully and promptly completed and approved as aforesaid. At the completion of said Work, the Subcontractor will remove all its equipment, unused materials and debris occasioned by its Work, and will leave the premises clean and in good, serviceable condition.",
    ""
   ]
  ],
  "lab": "L.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Indemnification & Insurance:",
    "bu"
   ],
   [
    " NOTE: NEW REQUIREMENTS EFFECTIVE SEPTEMBER 1, 2019: ",
    "b"
   ],
   [
    "To the fullest extent permitted by law, the Subcontractor shall defend, indemnify, and hold harmless the General Contractor, the Owner, and the General Contractor’s and Owner’s respective agents and employees from and against all claims, damages, losses, costs, and expenses including, but not limited to, attorney’s fees, arising out of or resulting from the performance of the Work provided that any such claims, damage, loss, cost, or expense ",
    ""
   ],
   [
    "(1) is attributable to bodily injury, sickness, disease, or death or injury to, damage to, or destruction of tangible property including the loss of use resulting therefrom, and (2) is caused in whole or in part by any negligent act or omission or breach of the Subcontractor or any of the Subcontractor’s subcontractors, agents, employees, or other persons or entities for which the Subcontractor may be liable or responsible as a result of any statutory, tort, or contractual duty. This indemnification obligation, to the fullest extent permitted by law, applies irrespective of whether or not any such claims, damage, loss or expense is caused in part by any party, person, or entity indemnified hereunder. Such obligation shall not be construed to negate, abridge, or otherwise reduce any other right or obligation of indemnity which would otherwise exist to any party or person described in this paragraph. The Subcontractor, as well as any lower tier subcontractor of the Subcontractor, shall also carry while the work is being performed - and for the necessary time period after the work is completed but during any applicable statute of limitations or statute of repose applicable to any claim or loss arising out of the work – the following insurance in a form acceptable to the General Contractor:",
    ""
   ]
  ],
  "lab": "M.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Commercial General Liability",
    "b"
   ]
  ],
  "lab": "1.",
  "ind": 62,
  "labx": 44,
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Commercial General Liability (CGL) with limits of insurance not less than $1,000,000 each occurrence and ",
    ""
   ],
   [
    "$2,000,000 annual aggregate.",
    ""
   ]
  ],
  "lab": "a)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "If the CGL coverage contains a General Aggregate Limit, such General Aggregate shall apply separately to each Project and location.",
    ""
   ]
  ],
  "lab": "b)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "CGL coverage shall be written on ISO Occurrence form CG 00 01 10 01 or a substitute or substantially similar form providing equivalent coverage and shall cover liability arising from premise and operations, independent contractors, products-completed operations and personal and advertising injury and liability assumed under an insured contract (including the tort liability of another assumed in a business contract).",
    ""
   ]
  ],
  "lab": "c)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "The General Contractor, Owner and all other parties required shall be included as additional insured on the CGL, using ISO Additional Insured Endorsement CG 20 10 04 13 and CG 20 37 04 13 or an equivalent or substantially similar coverage to the additional insured. This insurance for the additional insured shall be as broad as the coverage provided for the named insured Subcontractor. It shall apply as primary insurance on a non-contributing basis before any other insurance or self-insurance, including any deductible, maintained by or provide to, the additional insured.",
    ""
   ]
  ],
  "lab": "d)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "There shall be no endorsement or modification of the Subcontractor’s CGL policy arising from pollution, explosion, collapse, underground property damage or Work performed by Subcontractor.",
    ""
   ]
  ],
  "lab": "e)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Subcontractor shall maintain CGL coverage for itself and all additional insured for the duration of the Project and maintain completed operations coverage for itself and each additional insured during the necessary time period after the Project is completed but during any applicable statute of limitations or statute of repose applicable to any claim or loss arising out of the Project which shall be for, at least, 2 years after completion of the Work.",
    ""
   ]
  ],
  "lab": "f)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Business Auto Liability",
    "b"
   ]
  ],
  "lab": "2.",
  "ind": 62,
  "labx": 44,
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Business auto liability with limits not less than $1,000,000 each accident.",
    ""
   ]
  ],
  "lab": "a)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Business auto coverage must include coverage for the liability arising out of the use of all owned, leased, hired and non-owned automobile.",
    ""
   ]
  ],
  "lab": "b)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Commercial Umbrella/Excess Liability",
    "b"
   ]
  ],
  "lab": "3.",
  "ind": 62,
  "labx": 44,
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Commercial Umbrella/Excess - Umbrella/excess liability limits of no less than $1,000,000.",
    ""
   ]
  ],
  "lab": "a)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Umbrella coverage must include as insured all entities that are additional insured on the CGL.",
    ""
   ]
  ],
  "lab": "b)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Said umbrella coverage must also comply with the same general terms of the above-Section 4.M.1. pertaining to CGL coverage.",
    ""
   ]
  ],
  "lab": "c)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Workers Compensation and Employers Liability",
    "b"
   ]
  ],
  "lab": "4.",
  "ind": 62,
  "labx": 44,
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Workers Compensation and Employers Liability - Employers Liability insurance limits of at least $500,000 each accident for bodily injury by accident and $500,000 for employee for injury by disease.",
    ""
   ]
  ],
  "lab": "a)",
  "ind": 80,
  "labx": 64,
  "a": "j",
  "after": 1
 },
 {
  "k": "p",
  "r": [
   [
    "Waiver of Subrogation ",
    "b"
   ],
   [
    "– Subcontractor shall obtain from each of its insurers a waiver of subrogation on Commercial General Liability, Auto Liability, and Workers Compensation in favor of the General Contractor and Owner with respect to losses arising out of or in connection with the Work.",
    ""
   ]
  ],
  "lab": "5.",
  "ind": 62,
  "labx": 44,
  "a": "j",
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Certificate of Insurance ",
    "b"
   ],
   [
    "- A Certificate of Insurance shall be provided to the General Contractor before commencing the Work. Attached to each certificate of insurance shall be a copy of the Additional Insured Endorsement that is part of the Subcontractor’s Commercial General Liability (CGL) policy. The names of the Additional Insureds shall be: ",
    ""
   ],
   [
    " Leeward Construction, LLC ",
    "bu"
   ],
   [
    " and",
    "b"
   ],
   [
    " ",
    ""
   ],
   {
    "f": "OWNER_ENTITY",
    "s": "bu"
   },
   [
    " (project-owning entity).",
    ""
   ]
  ],
  "lab": "6.",
  "ind": 62,
  "labx": 44,
  "a": "j",
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Cancellation ",
    "b"
   ],
   [
    "- Each policy listed above and issued in the name of the Subcontractor shall include an endorsement stating that the policy will not be cancelled until at least 30 days' prior notice has been given to the General Contractor.",
    ""
   ]
  ],
  "lab": "7.",
  "ind": 62,
  "labx": 44,
  "a": "j",
  "after": 2
 },
 {
  "k": "p",
  "r": [
   [
    "Notice to Subcontractors ",
    "b"
   ],
   [
    "Please give this page to your Insurance Agent and have them forward a certificate and the policy endorsement to the General Contractor as soon as possible.",
    ""
   ]
  ],
  "lab": "8.",
  "ind": 62,
  "labx": 44,
  "a": "j",
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "THE FAILURE OF SUBCONTRACTOR TO STRICTLY COMPLY WITH THE TERMS OF THIS PARAGRAPH SHALL CONSTITUTE A MATERIAL BREACH OF THIS AGREEMENT RESULTING IN ITS AUTOMATIC TERMINATION.",
    "b"
   ]
  ],
  "ind": 18,
  "a": "j",
  "after": 6
 },
 {
  "k": "p",
  "r": [
   [
    "Lien Waivers:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "The Subcontractor, upon being requested so to do, will execute, and deliver to the General Contractor a complete written waiver or release, in form satisfactory to the General Contractor, of all liens of any kind for labor, materials, services or subcontracts of any tier involved in the performance of the Work covered under this subcontract. Subcontractor expressly agrees that he waives all rights to statutory or constitutional liens on any Work not fully completed by Subcontractor in full accord with this agreement. The Subcontractor shall remove or cause to be removed, within five days after written notice thereof, at its own cost and expense, any mechanic's lien or other claim which may be filed by any person or firm furnishing labor, materials, and/or services in connection with the Work covered by this Subcontract; and it will reimburse and save the General Contractor, Owner, and their respective employees, agents, heirs and assigns harmless from any expense or damage by reason of a breach hereof. Should the Subcontractor at any time fail to pay for labor, materials or services furnished in connection with any Work covered by this Agreement (or fail to cause the same to be paid for), then the General Contractor may, at its option, reserve said payments out of any monies due or to become due to the Subcontractor; and if any lien be filed, then the General Contractor may, at its option, pay for the release thereof and deduct such payment from any monies due or to become due to the Subcontractor.",
    ""
   ]
  ],
  "lab": "N.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Personal Conduct:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "The Subcontractor and/or his employees, agents, material supplier, and lower-tier Subcontractors shall at all times conduct themselves in a courteous, professional and businesslike manner towards the General Contractor’s clients, representatives, vendors and employees, including sales representatives and other Subcontractors providing goods and/or services to the General Contractor.",
    ""
   ]
  ],
  "lab": "O.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Termination & Remedies:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Should the Subcontractor fail to prosecute the Work with due diligence or in a proper manner, or fail to complete the Work within the time specified by the General Contractor, or violate or fail to perform any of the provisions of this Agreement binding upon it, or in any other manner be in default under this Agreement, the General Contractor shall not be obligated to further perform, or tender performance of, any of its obligations under this Agreement, and, in addition and without prejudice to any other remedies the General Contractor may have, the General Contractor shall, ",
    ""
   ],
   [
    "after 24 hours notice",
    "b"
   ],
   [
    ", have the right to take possession of all materials and appliances on the job and to finish the Work by such means as the Contractor may see fit, and if the unpaid balance exceeds the cost of finishing the Work, upon the expiration of the warranty herein defined, such excess shall be forfeited by the Subcontractor, but if such cost exceeds said unpaid balance, the Subcontractor, shall pay the difference to the General Contractor. Upon termination of this Agreement, General Contractor is hereby authorized by Subcontractor to withhold any and all retainage otherwise owed to Subcontractor for purposes of completing the of Work set forth in this Agreement. If the General Contractor itself finished said Work, or if General Contractor shall engage a replacement Subcontractor to finish said Work, then the total cost of finishing the Work shall include an additional 28% of all costs incurred in connection therewith, including supervision, and shall be billed from the withheld retainage. Subcontractor shall be liable to General Contractor for any and all amounts incurred by General Contractor in completing the Work set forth in this over and above said withheld retainage, together with interest accruing at the rate of eighteen percent (18%) per annum from the date of breach until fully paid plus reasonable attorney’s fees.",
    ""
   ]
  ],
  "lab": "P.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Dispute Resolution:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Any disputes between the parties hereto shall be submitted to mediation prior to the institution of any action brought under the terms of this Agreement. If mediation shall prove unsuccessful, then, and in that event, the sole and exclusive venue for any action brought hereunder shall be brought in the New Hanover County, North Carolina Superior Court. The parties hereto waive any and all objections which either of them might otherwise have to the jurisdiction of said venue, whether personal or subject matter.",
    ""
   ]
  ],
  "lab": "Q.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "No Release, No Waiver:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "No payment or payments made by the General Contractor during the progress of the ",
    ""
   ],
   [
    "Work or upon completion shall be construed as a release of the Subcontractor from any of its obligations hereunder, as an admission that the Subcontractor has performed any of the said obligations, as an approval or acceptance of the Work or materials, or as a waiver of any of the General Contractor's rights hereunder. Failure by the General Contractor to enforce strict performance by the Subcontractor of any of the requirements of this agreement shall not constitute a waiver or relinquishment of any of the General Contractor’s rights hereunder, with all requirements remaining enforceable in full at any time at the sole discretion of the General Contractor. Any amounts owing by the General Contractor to the Subcontractor under any provision of this Agreement, including amounts due or withheld in respect of completed portions of the Work, may be applied against any obligations of the Subcontractor relative to the Work performed under this, and/or any other Agreement between the parties.",
    ""
   ]
  ],
  "lab": "R.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Assignment:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "The General Contractor reserves the right, from time to time, to assign this Agreement, in whole or in part, but no assignment may be made by the Subcontractor of any of its rights, benefits or obligations hereunder, including the right to receive monies earned, without the written consent of the General Contractor.",
    ""
   ]
  ],
  "lab": "S.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Entire Agreement:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "This constitutes the entire agreement between the parties hereto, superseding all prior agreements, proposals, negotiations and understandings (if any), relating to the subject matter hereof, and is binding upon all the parties hereto and their respective heirs, personal representatives and assigns (to the extent the same is assignable), and cannot be supplemented, altered or modified in any way except in writing signed by the parties hereto. If any provision(s) of this Agreement shall be held unenforceable under law by a court of competent jurisdiction, the remaining provisions shall remain in full force and effect to the full extent of the law. Any pronoun used herein shall be construed to be of such number and gender as the context may require. Should any conflict arise between the terms of this Agreement and the terms of any exhibits or schedules ancillary hereto, all said conflicts shall be resolved in favor of the terms of this Agreement. This Agreement shall not be strictly construed against its drafter.",
    ""
   ]
  ],
  "lab": "T.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "p",
  "r": [
   [
    "Notices:",
    "bu"
   ],
   [
    " ",
    "b"
   ],
   [
    "Any notice required to be given hereunder by the General Contractor to the Subcontractor shall be deemed to be given on the date such notice is either faxed, emailed, delivered in person, or is posted in the U.S. Certified Mail addressed to the Subcontractor at the above address.",
    ""
   ]
  ],
  "lab": "U.",
  "ind": 40,
  "labx": 18,
  "a": "j",
  "after": 4
 },
 {
  "k": "break"
 },
 {
  "k": "p",
  "r": [
   [
    "IN WITNESS WHEREOF, ",
    "b"
   ],
   [
    "this Agreement is entered into as of the day and year first written above.",
    ""
   ]
  ],
  "after": 30
 },
 {
  "k": "sig"
 }
];
