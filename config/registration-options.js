'use strict';

/*
 * EyeConnect professional profile options.
 *
 * This file is the single source of truth for the registration flow. It is
 * served to the browser through GET /api/registration/options, so professions,
 * qualifications and workplace types can be edited here without touching the
 * registration page or the API validation.
 *
 * `role` maps each profession to the existing Optical Community role values so
 * the rest of the app (jobs, learning, admin) keeps working unchanged.
 */

const PROFESSIONS = [
  {
    id: 'doctor',
    label: 'Doctor',
    role: 'professional',
    qualifications: [
      'MBBS',
      'MS Ophthalmology',
      'MD Ophthalmology',
      'DNB Ophthalmology',
      'Fellowship / Other'
    ]
  },
  {
    id: 'optometrist',
    label: 'Optometrist',
    role: 'optometrist',
    qualifications: [
      'Bachelor of Optometry',
      'Master of Optometry',
      'Doctor of Optometry',
      'Other'
    ]
  },
  {
    id: 'vision_technician',
    label: 'Vision Technician (VT)',
    role: 'optical_technician',
    qualifications: [
      'Vision Technician',
      'Vision Assistant',
      'Refractionist Technician',
      'Other'
    ]
  },
  {
    id: 'diploma_holder',
    label: 'Diploma Holder',
    role: 'professional',
    qualifications: [
      'Diploma in Ophthalmic Assistant (DOA)',
      'Diploma in Optometry',
      'Diploma in Ophthalmic Technician',
      'Diploma in OT Assistant',
      'Other'
    ]
  },
  {
    id: 'optical_store_owner',
    label: 'Optical Store Owner',
    role: 'shop_owner',
    qualifications: ['Optical Store Owner']
  },
  {
    id: 'sales_executive',
    label: 'Sales Executive',
    role: 'professional',
    qualifications: [
      'Optical Sales Executive',
      'Ophthalmic Product Sales',
      'Medical Representative – Eye-care',
      'PRO (Public Relations Officer)',
      'Other'
    ]
  },
  {
    id: 'optical_fitter',
    label: 'Optical Fitter',
    role: 'optical_technician',
    qualifications: ['Spectacle Fitter']
  },
  {
    id: 'wholesaler_distributor',
    label: 'Wholesaler / Distributor',
    role: 'company',
    multi: true,
    qualifications: [
      'Optical Frame Wholesaler',
      'Optical Lens Wholesaler',
      'Contact Lens Distributor',
      'Optical Equipment Supplier',
      'Ophthalmic Product Distributor',
      'Other'
    ]
  },
  {
    id: 'hospital_staff',
    label: 'Hospital Staff',
    role: 'professional',
    qualifications: [
      'Hospital Receptionist',
      'OT Technician',
      'Cataract Counselor',
      'Patient Counselor',
      'Hospital Marketing Executive',
      'PRO (Public Relations Officer)',
      'Hospital Manager',
      'Other'
    ]
  },
  {
    id: 'student',
    label: 'Student',
    role: 'student',
    qualifications: ['Student']
  },
  {
    id: 'other',
    label: 'Other',
    role: 'professional',
    manual: true,
    qualifications: []
  }
];

const WORKPLACE_TYPES = [
  { id: 'eye_hospital', label: 'Eye Hospital' },
  { id: 'optical_shop', label: 'Optical Shop' },
  { id: 'vision_center', label: 'Vision Center' },
  { id: 'optical_company', label: 'Optical Company' },
  { id: 'wholesale_distribution', label: 'Wholesale / Distribution Company' },
  { id: 'medical_company', label: 'Medical Company' },
  { id: 'self_employed', label: 'Self-employed' },
  { id: 'not_working', label: 'Not Currently Working' },
  { id: 'student', label: 'Student' },
  { id: 'other', label: 'Other' }
];

const EXPERIENCE_LEVELS = [
  'Fresher',
  '1–2 years',
  '3–5 years',
  '5–10 years',
  '10+ years'
];

const STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry'
];

const PROFESSION_BY_ID = new Map(PROFESSIONS.map((item) => [item.id, item]));
const WORKPLACE_BY_ID = new Map(WORKPLACE_TYPES.map((item) => [item.id, item]));

function professionLabel(id) {
  const item = PROFESSION_BY_ID.get(id);
  return item ? item.label : '';
}

function workplaceLabel(id) {
  const item = WORKPLACE_BY_ID.get(id);
  return item ? item.label : '';
}

module.exports = {
  professions: PROFESSIONS,
  workplaceTypes: WORKPLACE_TYPES,
  experienceLevels: EXPERIENCE_LEVELS,
  states: STATES,
  PROFESSION_BY_ID,
  WORKPLACE_BY_ID,
  professionLabel,
  workplaceLabel
};
