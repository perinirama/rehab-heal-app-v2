'use strict';
/* Starting versions of the two forms, taken from the Tally forms on 21 December 2026.
   Monika can change them in the app. Alert flags are a first draft for her to confirm. */
window.DEFAULT_FORMS = {
  consultation: {
    id: 'consultation', title: 'Consultation', version: 1,
    screens: [
      { id: 's_details', title: 'Your details', fields: [
        { id: 'privacy', type: 'info', label: '', text: 'Rehab & Heal Ltd uses your personal and health information to treat you safely. Our privacy policy at rehabandheal.com/privacy-policy explains how we use it and your rights.' },
        { id: 'name', type: 'text', label: 'Full name', required: true, locked: true, role: 'name' },
        { id: 'phone', type: 'tel', label: 'Phone number', required: true, locked: true, role: 'phone' },
        { id: 'email', type: 'email', label: 'Email', role: 'email' },
        { id: 'adult', type: 'checkbox', label: 'I confirm that I am 18 or over', required: true }
      ] },
      { id: 's_health', title: 'Your health', fields: [
        { id: 'conditions', type: 'multi', label: 'Do any of these apply to you?', help: 'Select all that apply.', required: true, options: [
          { id: 'pacemaker', text: 'Cardiac pacemaker', alert: true },
          { id: 'heart', text: 'Heart condition', alert: true },
          { id: 'metal', text: 'Metal implant(s)' },
          { id: 'prosthetics', text: 'Prosthetics' },
          { id: 'dvt', text: 'Thrombosis or DVT', alert: true },
          { id: 'cancer', text: 'Cancer', alert: true },
          { id: 'tumours', text: 'Malignant tumours', alert: true },
          { id: 'infection', text: 'Active infection or open wound', alert: true },
          { id: 'pregnancy', text: 'Pregnancy', alert: true },
          { id: 'kidney', text: 'Kidney problems' },
          { id: 'varicose', text: 'Varicose veins' },
          { id: 'heat', text: 'Intolerance to heat' },
          { id: 'epilepsy', text: 'Epilepsy' },
          { id: 'bp', text: 'High or low blood pressure' },
          { id: 'diabetes', text: 'Diabetes' },
          { id: 'mental', text: 'Depression or anxiety' },
          { id: 'allergies', text: 'Allergies' },
          { id: 'surgery', text: 'Surgery in the last 6 months', alert: true },
          { id: 'skin_inf', text: 'Skin infection' },
          { id: 'hiv', text: 'HIV' },
          { id: 'sensitive', text: 'Sensitive skin' },
          { id: 'hepatitis', text: 'Hepatitis' },
          { id: 'eczema', text: 'Eczema or psoriasis' },
          { id: 'fungal', text: 'Fungal infection or athlete’s foot' },
          { id: 'piercings', text: 'Piercings or tattoos' },
          { id: 'other', text: 'Something else' },
          { id: 'none', text: 'None of these', exclusive: true }
        ] },
        { id: 'metal_where', type: 'text', label: 'Where is the metal implant?', required: true, show: { field: 'conditions', op: 'includes', value: 'metal' } },
        { id: 'prosthesis_where', type: 'text', label: 'Where is the prosthesis?', required: true, show: { field: 'conditions', op: 'includes', value: 'prosthetics' } },
        { id: 'details', type: 'textarea', label: 'Please give more details', required: true, show: { field: 'conditions', op: 'someExcept', value: 'none' } },
        { id: 'medication', type: 'choice', label: 'Are you taking any medication?', required: true, options: [{ id: 'no', text: 'No' }, { id: 'yes', text: 'Yes' }] },
        { id: 'medication_list', type: 'textarea', label: 'Please list your medication', required: true, show: { field: 'medication', op: 'equals', value: 'yes' } }
      ] },
      { id: 's_pregnancy', title: 'Your pregnancy', show: { field: 'conditions', op: 'includes', value: 'pregnancy' }, fields: [
        { id: 'preg_list', type: 'info', label: 'Please read this list carefully', text: 'First trimester of pregnancy\nHigh-risk pregnancy conditions\nPreeclampsia or severe hypertension\nSevere swelling of unknown origin\nFirst trimester complications\nHistory of miscarriage or current bleeding\nActive infections\nFever\nUlcers\nBleeding disorders\nCancer with treatment finished less than 2 years ago (a GP or oncologist referral is needed for this treatment)\nDeep vein thrombosis (DVT)\nEpilepsy\nHeart conditions\nMalignant tumours (unless after treatment and approved by a doctor)\nOpen wounds (areas with open wounds won’t be treated)\nThrombosis\nKidney failure\nUncontrolled hypertension\nAscites' },
        { id: 'preg_confirm', type: 'checkbox', label: 'I confirm I do not have any of these.', help: 'If any of these apply, or you’re not sure, please stop here and speak to Monika.', required: true }
      ] },
      { id: 's_treatments', title: 'Treatments you agree to', fields: [
        { id: 'mod_intro', type: 'info', label: '', text: 'Different treatments can be combined in your session. Choose No for any you don’t want.' },
        { id: 'iastm_info', type: 'info', label: 'What is IASTM?', text: 'Instrument-assisted soft tissue mobilisation (IASTM) is a variation of traditional cross-fibre or transverse friction massage, using stainless steel instruments of different sizes and shapes. It “breaks up” or “softens” scar tissue, allowing a more regular return of function in the treated area.' },
        { id: 'iastm', type: 'choice', label: 'IASTM', required: true, options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] },
        { id: 'cupping_info', type: 'info', label: 'What is dry cupping?', text: 'Myofascial cupping decompresses the skin and fascia to improve tissue mobility, movement and pain. The soft tissue is drawn into the cups, helping fluid movement and nutrient supply. Cupping improves circulation and helps drain lymph fluid.' },
        { id: 'cupping', type: 'choice', label: 'Dry cupping', required: true, options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] },
        { id: 'cupping_effects', type: 'info', label: 'Reactions to cupping', show: { field: 'cupping', op: 'equals', value: 'yes' }, text: 'Local discomfort during the treatment\nReddening of the skin\nSuperficial bruising\nRed or purple circular marks that may last 7 to 14 days\nSoreness after treatment\n\nAvoid hot showers, baths, saunas, hot tubs and hard exercise for at least 24 hours. These reactions are normal and, in some cases, desirable and unavoidable.' },
        { id: 'needling_info', type: 'info', label: 'What is acupuncture or dry needling?', text: 'Acupuncture is a therapy in which fine needles are inserted into specific points on the body. Dry needling is used for pain and movement problems linked to myofascial trigger points.' },
        { id: 'needling', type: 'choice', label: 'Acupuncture or dry needling', required: true, options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] },
        { id: 'needling_effects', type: 'info', label: 'Safety and side effects', show: { field: 'needling', op: 'equals', value: 'yes' }, text: 'Both are generally very safe. Serious side effects occur in fewer than 1 in 10,000 treatments.\n\nDrowsiness affects a small number of people. If it affects you, don’t drive.\nMinor bleeding or bruising occurs in about 3% of treatments.\nExisting symptoms can get worse after treatment (fewer than 3% of patients). Tell your practitioner, though it’s usually a good sign.\nFainting can occur, particularly at the first treatment.\n\nTell your practitioner if you have ever had a fit, faint or funny turn; have a pacemaker or other electrical implant; have a bleeding disorder; take anticoagulants or other medication; or have damaged heart valves or another particular risk of infection.\n\nSingle-use, sterile, disposable needles are used.' },
        { id: 'electro', type: 'choice', label: 'Electrotherapy, Tecar or ultrasound', required: true, show: { field: 'conditions', op: 'notIncludesAny', value: ['pacemaker', 'dvt', 'cancer', 'tumours', 'infection', 'pregnancy'] }, options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] },
        { id: 'electro_effects', type: 'info', label: 'Common side effects', show: { field: 'electro', op: 'equals', value: 'yes' }, text: 'Tecar: mild skin irritation or redness; a temporary increase in pain; discomfort from the heat.\nElectrotherapy: skin irritation or redness where the electrodes sit; tingling or discomfort; a rare risk of burns or muscle twitching.\nUltrasound: mild discomfort or warmth; a temporary increase in pain; a rare risk of burns if used incorrectly.' }
      ] },
      { id: 's_agreement', title: 'Your agreement', fields: [
        { id: 'agree_treatment', type: 'checkbox', label: 'I have read the information about the treatments I chose and I agree to receive them. I can refuse or stop at any time.', required: true, consent: true },
        { id: 'accurate', type: 'checkbox', label: 'The information I have given is accurate and complete, as far as I know. I will tell my therapist about any changes to my health or medication before each session.', required: true, consent: true },
        { id: 'before_start', type: 'choice', label: 'Before we start', required: true, options: [
          { id: 'proceed', text: 'I understand the treatment and want to go ahead' },
          { id: 'gp', text: 'I want to speak to my GP or consultant first', alert: true, alertText: 'Wants to speak to their GP or consultant before treatment' }] },
        { id: 'health_consent', type: 'checkbox', label: 'I consent to Rehab & Heal Ltd recording and using my health information to assess and treat me safely, as explained in the privacy policy. I can withdraw this consent at any time by contacting Rehab & Heal.', required: true, locked: true, consent: true },
        { id: 'optional_info', type: 'info', label: 'Optional choices', text: 'You don’t have to agree to these.' },
        { id: 'photo_consent', type: 'checkbox', label: 'You may take and keep photos to track my progress. They won’t be used for marketing.', role: 'photoConsent', consent: true },
        { id: 'gp_contact', type: 'checkbox', label: 'You may contact my GP about my treatment.', consent: true },
        { id: 'marketing', type: 'checkbox', label: 'Send me wellbeing tips, news and offers by email. I can unsubscribe at any time.', consent: true }
      ] },
      { id: 's_sign', title: 'Signature', fields: [
        { id: 'signature', type: 'signature', label: 'Your signature', required: true, locked: true }
      ] }
    ]
  },
  visit: {
    id: 'visit', title: 'Visit log', version: 1,
    screens: [
      { id: 's_staff', title: 'Before handing over', staff: true, fields: [
        { id: 'therapist', type: 'text', label: 'Therapist', required: true, default: 'Monika Sliwinska' },
        { id: 'treatment', type: 'choice', label: 'Treatment today', required: true, options: [
          'Lymphatic drainage massage', 'MLD post-op', 'Lymphoedema management', 'Pregnancy massage or MLD', 'Sculpting massage', 'Remedial massage', 'Sports massage', 'Deep tissue massage', 'Swedish massage', 'Trigger point therapy', 'Myofascial release', 'Acupuncture or dry needling', 'Dry cupping', 'Tecar therapy', 'Ultrasound or cavitation'
        ].map((t, i) => ({ id: 't' + i, text: t })) }
      ] },
      { id: 's_client', title: 'Today’s visit', fields: [
        { id: 'changed', type: 'choice', label: 'Has anything changed in your health, medication or pregnancy since your last visit?', required: true, options: [
          { id: 'no', text: 'No, nothing has changed' }, { id: 'yes', text: 'Yes, something has changed', alert: true, alertText: 'Health, medication or pregnancy has changed since the last visit' }] },
        { id: 'changed_details', type: 'textarea', label: 'What has changed?', required: true, show: { field: 'changed', op: 'equals', value: 'yes' } },
        { id: 'agree_today', type: 'checkbox', label: 'I agree to today’s treatment.', required: true, consent: true },
        { id: 'signature', type: 'signature', label: 'Your signature', required: true, locked: true }
      ] }
    ]
  }
};
