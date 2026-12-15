'use strict';
/* Placeholder data for the stub bridge.
   Every name, code, national id and phone number here is fake and exists only
   while a test runs. Nothing in this file is written to the app or the repo
   build. */

function roster() {
  return {
    C1: {
      label: 'الفرقة الأولى 2025-2026',
      year: '2025-2026',
      students: [
        {
          code: 'TEST-001', name: 'طالب تجريبي واحد', nid: '11111111111111',
          phone: '01000000001', gov: 'الدقهلية', group: 'أ', verify: 'مكتمل',
          notes: 'ملاحظة تجريبية', type: 'عادي', pay: 'مسدد'
        },
        {
          code: 'TEST-002', name: 'طالبة تجريبية اثنان', nid: '11111111111112',
          phone: '01000000002', gov: 'الدقهلية', group: 'ب', verify: 'ناقص',
          notes: '', type: 'عادي', pay: 'ناقص'
        },
        {
          code: 'TEST-003', name: 'طالب تجريبي ثلاثة', nid: '11111111111113',
          phone: '01000000003', gov: 'كفر الشيخ', group: 'أ', verify: '',
          notes: '', type: 'وافد', pay: 'مسدد'
        }
      ],
      docs: [
        { code: 'DOC-1', name: 'شهادة الميلاد' },
        { code: 'DOC-2', name: 'صورة البطاقة' }
      ],
      sessions: [
        { code: 'SES-01', date: '2026-01-10' },
        { code: 'SES-02', date: '2026-01-17' }
      ],
      attendance: {
        'SES-01': [
          { code: 'TEST-001', name: 'طالب تجريبي واحد', status: '' },
          { code: 'TEST-002', name: 'طالبة تجريبية اثنان', status: '' },
          { code: 'TEST-003', name: 'طالب تجريبي ثلاثة', status: 'غايب' }
        ],
        'SES-02': [
          { code: 'TEST-001', name: 'طالب تجريبي واحد', status: '' },
          { code: 'TEST-002', name: 'طالبة تجريبية اثنان', status: '' },
          { code: 'TEST-003', name: 'طالب تجريبي ثلاثة', status: '' }
        ]
      }
    },
    C2: {
      label: 'الفرقة الثانية 2024-2025',
      year: '2024-2025',
      students: [
        {
          code: 'TEST-101', name: 'طالبة تجريبية أربعة', nid: '11111111111121',
          phone: '01000000011', gov: 'الدقهلية', group: 'ج', verify: 'مكتمل',
          notes: '', type: 'عادي', pay: 'مسدد'
        }
      ],
      docs: [{ code: 'DOC-1', name: 'شهادة الميلاد' }],
      sessions: [{ code: 'SES-11', date: '2026-01-12' }],
      attendance: {
        'SES-11': [{ code: 'TEST-101', name: 'طالبة تجريبية أربعة', status: '' }]
      }
    }
  };
}

const USER = { user: 'staff.test', pass: 'Passw0rd-test-1234', name: 'موظف تجريبي', role: 'إدارة' };

module.exports = { roster, USER };
