import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import mongoose from 'mongoose'
import ExcelJS from 'exceljs'
import connectDB from '@alias/config/db'
import { User, PatientProfile, DoctorProfile, Hospital } from '@alias/models'
import { UserType } from '@alias/validators'
import { getObjectIdString } from '@alias/utils/objectid'

type CliOptions = {
  outputPath?: string
  hospitalCode?: string
  excludeTest?: boolean
  onlyTest?: boolean
}

function parseCliArgs(argv: string[]): CliOptions {
  const options: CliOptions = {}

  for (const arg of argv) {
    if (arg.startsWith('--out=')) {
      options.outputPath = arg.split('=')[1]
      continue
    }
    if (arg.startsWith('--hospital=')) {
      options.hospitalCode = arg.split('=')[1].toUpperCase().trim()
      continue
    }
    if (arg === '--exclude-test' || arg === '--only-genuine' || arg === '--no-test') {
      options.excludeTest = true
      continue
    }
    if (arg === '--only-test') {
      options.onlyTest = true
      continue
    }
    if (arg === '--help' || arg === '-h') {
      console.log('Usage: npm run export:patients -- [options]')
      console.log('')
      console.log('Options:')
      console.log('  --out=<path>         Output path for the .xlsx file (default: exports/patients_export_<timestamp>.xlsx)')
      console.log('  --hospital=<code>    Filter patients by hospital code')
      console.log('  --exclude-test       Exclude test/demo users from the export (only genuine users)')
      console.log('  --only-genuine       Alias for --exclude-test')
      console.log('  --only-test          Export only test/demo users')
      console.log('  --help, -h           Show this help message')
      process.exit(0)
    }
  }

  return options
}

export type UserClassificationResult = {
  isTest: boolean
  classification: 'Genuine' | 'Test / Demo'
  reason: string
}

export function classifyUser(
  user: { login_id?: string },
  profile: any,
  hospital?: { name?: string; code?: string } | null
): UserClassificationResult {
  const loginId = (user?.login_id || '').toLowerCase().trim()
  const demographics = profile?.demographics || {}
  const name = (demographics.name || '').toLowerCase().trim()
  const phone = (demographics.phone || '').replace(/[^0-9]/g, '')
  const kinName = (demographics.next_of_kin?.name || '').toLowerCase().trim()
  const diagnosis = (profile?.medical_config?.diagnosis || '').toLowerCase().trim()
  const hospName = (hospital?.name || '').toLowerCase().trim()
  const hospCode = (hospital?.code || '').toLowerCase().trim()

  const testKeywords = ['test', 'demo', 'dummy', 'sample', 'fake', 'mock', 'trial', 'temp', 'tester', 'john doe', 'jane doe', 'asdf', 'qwerty', 'foo', 'bar', "Hello", "karthickjs"]

  // 1. Check Login ID
  for (const kw of testKeywords) {
    if (loginId.includes(kw)) {
      return { isTest: true, classification: 'Test / Demo', reason: `Login ID contains '${kw}'` }
    }
  }
  if (/^(1234|0000|9999|1111|12345|123456)/.test(loginId)) {
    return { isTest: true, classification: 'Test / Demo', reason: 'Login ID has dummy pattern' }
  }

  // 2. Check Name
  for (const kw of testKeywords) {
    if (name === kw || name.startsWith(`${kw} `) || name.endsWith(` ${kw}`) || name.includes(` ${kw} `) || name.includes(kw)) {
      return { isTest: true, classification: 'Test / Demo', reason: `Patient name contains '${kw}'` }
    }
  }

  // 3. Check Phone Numbers (dummy patterns like 1234567890, 0000000000, 9999999999, 1111111111)
  if (phone) {
    if (phone.length >= 10) {
      const uniqueDigits = new Set(phone.slice(-10)).size
      if (uniqueDigits === 1) {
        return { isTest: true, classification: 'Test / Demo', reason: 'Phone has repeating dummy digits' }
      }
      if (phone.endsWith('1234567890') || phone.endsWith('0123456789') || phone.endsWith('9876543210')) {
        return { isTest: true, classification: 'Test / Demo', reason: 'Phone has sequential dummy digits' }
      }
    }
  }

  // 4. Check Next of Kin
  for (const kw of ['test', 'dummy', 'sample', 'fake']) {
    if (kinName.includes(kw)) {
      return { isTest: true, classification: 'Test / Demo', reason: `Next of kin contains '${kw}'` }
    }
  }

  // 5. Check Hospital
  if (hospName.includes('test') || hospName.includes('demo') || hospCode.includes('TEST') || hospCode.includes('DEMO')) {
    return { isTest: true, classification: 'Test / Demo', reason: 'Associated with Test/Demo Hospital' }
  }

  // 6. Check Diagnosis
  if (diagnosis.includes('test') || diagnosis.includes('dummy') || diagnosis.includes('sample')) {
    return { isTest: true, classification: 'Test / Demo', reason: 'Diagnosis indicates test entry' }
  }

  return { isTest: false, classification: 'Genuine', reason: 'Genuine patient record' }
}

function formatDate(date: Date | string | null | undefined): string {
  if (!date) return ''
  const d = new Date(date)
  if (isNaN(d.getTime())) return ''
  return d.toISOString().split('T')[0]
}

function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return ''
  const d = new Date(date)
  if (isNaN(d.getTime())) return ''
  return d.toISOString().replace('T', ' ').substring(0, 19)
}

function applyHeaderStyles(worksheet: ExcelJS.Worksheet) {
  const headerRow = worksheet.getRow(1)
  headerRow.height = 28
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E3A8A' }, // Deep Navy Blue
    }
    cell.font = {
      bold: true,
      color: { argb: 'FFFFFFFF' },
      size: 11,
      name: 'Calibri',
    }
    cell.alignment = {
      vertical: 'middle',
      horizontal: 'center',
      wrapText: true,
    }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    }
  })
}

function autoFitColumns(worksheet: ExcelJS.Worksheet, minWidth: number = 12, maxWidth: number = 50) {
  worksheet.columns.forEach((column) => {
    let maxLen = 0
    if (column.header) {
      maxLen = String(column.header).length
    }
    column.eachCell?.({ includeEmpty: false }, (cell, rowNumber) => {
      if (rowNumber === 1) return
      const cellVal = cell.value
      if (cellVal !== null && cellVal !== undefined) {
        let valStr = ''
        if (typeof cellVal === 'object' && 'text' in cellVal) {
          valStr = String(cellVal.text)
        } else if (cellVal instanceof Date) {
          valStr = cellVal.toISOString().split('T')[0]
        } else {
          valStr = String(cellVal)
        }
        const lines = valStr.split('\n')
        for (const line of lines) {
          if (line.length > maxLen) {
            maxLen = line.length
          }
        }
      }
    })
    column.width = Math.min(Math.max(maxLen + 4, minWidth), maxWidth)
  })
}

function applyDataRowStyles(worksheet: ExcelJS.Worksheet) {
  for (let rowIdx = 2; rowIdx <= worksheet.rowCount; rowIdx++) {
    const row = worksheet.getRow(rowIdx)
    row.height = 22
    const isEven = rowIdx % 2 === 0
    row.eachCell({ includeEmpty: true }, (cell) => {
      if (!cell.fill || (cell.fill.type === 'pattern' && !cell.fill.fgColor)) {
        if (isEven) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF8FAFC' }, // subtle slate-50
          }
        }
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      }
      cell.font = {
        size: 10.5,
        name: 'Calibri',
      }
      if (!cell.alignment) {
        cell.alignment = { vertical: 'middle' }
      }
    })
  }
}

async function exportPatients() {
  const options = parseCliArgs(process.argv.slice(2))

  console.log('Connecting to database...')
  await connectDB()

  console.log('Fetching patient users and profiles...')
  const patientUsers = await User.find({ user_type: UserType.PATIENT }).lean()
  const profileIds = patientUsers.map((u) => u.profile_id).filter(Boolean)

  const patientProfiles = await PatientProfile.find({ _id: { $in: profileIds } }).lean()
  const profileMap = new Map<string, any>()
  for (const profile of patientProfiles) {
    profileMap.set(getObjectIdString(profile._id)!, profile)
  }

  // Pre-fetch all doctors (Users + DoctorProfiles) for name resolution
  const doctorUsers = await User.find({ user_type: UserType.DOCTOR }).lean()
  const doctorProfileIds = doctorUsers.map((u) => u.profile_id).filter(Boolean)
  const doctorProfiles = await DoctorProfile.find({ _id: { $in: doctorProfileIds } }).lean()
  const doctorProfileMap = new Map<string, any>()
  for (const docProf of doctorProfiles) {
    doctorProfileMap.set(getObjectIdString(docProf._id)!, docProf)
  }

  // Map Doctor User ID -> Doctor Profile & Doctor Profile ID -> Doctor Profile
  const doctorMap = new Map<string, { name: string; department: string; phone: string; loginId: string }>()
  for (const docUser of doctorUsers) {
    const docUserIdStr = getObjectIdString(docUser._id)!
    const docProfIdStr = getObjectIdString(docUser.profile_id)
    const docProf = docProfIdStr ? doctorProfileMap.get(docProfIdStr) : null
    const docData = {
      name: docProf?.name || 'Unassigned',
      department: docProf?.department || '',
      phone: docProf?.contact_number || '',
      loginId: docUser.login_id || '',
    }
    doctorMap.set(docUserIdStr, docData)
    if (docProfIdStr) {
      doctorMap.set(docProfIdStr, docData)
    }
  }

  // Pre-fetch Hospitals
  const hospitals = await Hospital.find({}).lean()
  const hospitalMap = new Map<string, { name: string; code: string; location: string }>()
  for (const hosp of hospitals) {
    hospitalMap.set(getObjectIdString(hosp._id)!, {
      name: hosp.name,
      code: hosp.code,
      location: hosp.location,
    })
  }

  // Filter if hospital code requested
  let filteredUsers = patientUsers
  if (options.hospitalCode) {
    const targetHospIds = new Set(
      hospitals
        .filter((h) => h.code?.toUpperCase() === options.hospitalCode)
        .map((h) => getObjectIdString(h._id)!)
    )
    filteredUsers = patientUsers.filter((u) => {
      const prof = profileMap.get(getObjectIdString(u.profile_id)!)
      const profHospId = getObjectIdString(prof?.hospital_id)
      return profHospId && targetHospIds.has(profHospId)
    })
  }

  // Filter Test vs Genuine if CLI option specified
  if (options.excludeTest) {
    filteredUsers = filteredUsers.filter((u) => {
      const prof = profileMap.get(getObjectIdString(u.profile_id)!)
      const hosp = prof?.hospital_id ? hospitalMap.get(getObjectIdString(prof.hospital_id)!) : null
      const res = classifyUser(u, prof, hosp)
      return !res.isTest
    })
    console.log(`Filtered to GENUINE users only (--exclude-test): ${filteredUsers.length} patients remaining`)
  } else if (options.onlyTest) {
    filteredUsers = filteredUsers.filter((u) => {
      const prof = profileMap.get(getObjectIdString(u.profile_id)!)
      const hosp = prof?.hospital_id ? hospitalMap.get(getObjectIdString(prof.hospital_id)!) : null
      const res = classifyUser(u, prof, hosp)
      return res.isTest
    })
    console.log(`Filtered to TEST / DEMO users only (--only-test): ${filteredUsers.length} patients remaining`)
  }

  console.log(`Processing ${filteredUsers.length} patient records...`)

  // Initialize ExcelJS Workbook
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'VitaLink Health System'
  workbook.created = new Date()

  // ----------------------------------------------------
  // Sheet 1: Patients Overview (Master Sheet)
  // ----------------------------------------------------
  const overviewSheet = workbook.addWorksheet('Patients Overview', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })

  overviewSheet.columns = [
    { header: 'Patient ID', key: 'loginId', width: 16 },
    { header: 'Patient Name', key: 'name', width: 22 },
    { header: 'Age', key: 'age', width: 8 },
    { header: 'Gender', key: 'gender', width: 10 },
    { header: 'Phone Number', key: 'phone', width: 16 },
    { header: 'Phone Status', key: 'phoneStatus', width: 14 },
    { header: 'Account Status', key: 'accountStatus', width: 15 },
    { header: 'Hospital Name', key: 'hospitalName', width: 25 },
    { header: 'Hospital Code', key: 'hospitalCode', width: 15 },
    { header: 'Assigned Doctor', key: 'doctorName', width: 22 },
    { header: 'Doctor Dept', key: 'doctorDept', width: 18 },
    { header: 'Primary Diagnosis', key: 'diagnosis', width: 25 },
    { header: 'Medical History', key: 'medicalHistorySummary', width: 35 },
    { header: 'Therapy Drug', key: 'therapyDrug', width: 18 },
    { header: 'Therapy Start Date', key: 'therapyStartDate', width: 18 },
    { header: 'Target INR Min', key: 'targetInrMin', width: 15 },
    { header: 'Target INR Max', key: 'targetInrMax', width: 15 },
    { header: 'Next Review Date', key: 'nextReviewDate', width: 18 },
    { header: 'Mon Dose (mg)', key: 'monDose', width: 14 },
    { header: 'Tue Dose (mg)', key: 'tueDose', width: 14 },
    { header: 'Wed Dose (mg)', key: 'wedDose', width: 14 },
    { header: 'Thu Dose (mg)', key: 'thuDose', width: 14 },
    { header: 'Fri Dose (mg)', key: 'friDose', width: 14 },
    { header: 'Sat Dose (mg)', key: 'satDose', width: 14 },
    { header: 'Sun Dose (mg)', key: 'sunDose', width: 14 },
    { header: 'Total Doses Taken', key: 'takenDosesCount', width: 18 },
    { header: 'Total INR Logs', key: 'inrLogsCount', width: 15 },
    { header: 'Latest INR Value', key: 'latestInrValue', width: 16 },
    { header: 'Latest INR Test Date', key: 'latestInrDate', width: 20 },
    { header: 'Total Health Logs', key: 'healthLogsCount', width: 18 },
    { header: 'Treatment Instructions', key: 'instructions', width: 35 },
    { header: 'Next of Kin Name', key: 'kinName', width: 20 },
    { header: 'Next of Kin Relation', key: 'kinRelation', width: 18 },
    { header: 'Next of Kin Phone', key: 'kinPhone', width: 18 },
  ]

  // ----------------------------------------------------
  // Sheet 2: Medical History (Detailed Conditions)
  // ----------------------------------------------------
  const medHistorySheet = workbook.addWorksheet('Medical History', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  medHistorySheet.columns = [
    { header: 'Patient ID', key: 'loginId', width: 16 },
    { header: 'Patient Name', key: 'patientName', width: 22 },
    { header: 'User Category', key: 'userCategory', width: 16 },
    { header: 'Condition / Diagnosis', key: 'condition', width: 35 },
    { header: 'Duration Value', key: 'durationValue', width: 15 },
    { header: 'Duration Unit', key: 'durationUnit', width: 15 },
    { header: 'Formatted Duration', key: 'formattedDuration', width: 20 },
  ]

  // ----------------------------------------------------
  // Sheet 3: Weekly Dosage & Dose Tracking
  // ----------------------------------------------------
  const doseSheet = workbook.addWorksheet('Dose Tracking', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  doseSheet.columns = [
    { header: 'Patient ID', key: 'loginId', width: 16 },
    { header: 'Patient Name', key: 'patientName', width: 22 },
    { header: 'User Category', key: 'userCategory', width: 16 },
    { header: 'Medication', key: 'therapyDrug', width: 18 },
    { header: 'Prescribed Mon-Sun (mg)', key: 'weeklySchedule', width: 32 },
    { header: 'Dose Taken Recorded Date/Time', key: 'takenDateTime', width: 28 },
    { header: 'Dose Taken Date', key: 'takenDate', width: 16 },
  ]

  // ----------------------------------------------------
  // Sheet 4: INR History
  // ----------------------------------------------------
  const inrSheet = workbook.addWorksheet('INR History', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  inrSheet.columns = [
    { header: 'Patient ID', key: 'loginId', width: 16 },
    { header: 'Patient Name', key: 'patientName', width: 22 },
    { header: 'User Category', key: 'userCategory', width: 16 },
    { header: 'Test Date', key: 'testDate', width: 16 },
    { header: 'Upload Date/Time', key: 'uploadedAt', width: 22 },
    { header: 'INR Value', key: 'inrValue', width: 12 },
    { header: 'Target Range', key: 'targetRange', width: 15 },
    { header: 'In Target Range?', key: 'inTargetRange', width: 18 },
    { header: 'Critical Flag', key: 'isCritical', width: 15 },
    { header: 'Doctor / Clinical Notes', key: 'notes', width: 35 },
    { header: 'Report Reference (File/Asset)', key: 'fileRef', width: 40 },
  ]

  // ----------------------------------------------------
  // Sheet 5: Health Logs
  // ----------------------------------------------------
  const healthLogsSheet = workbook.addWorksheet('Health Logs', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  healthLogsSheet.columns = [
    { header: 'Patient ID', key: 'loginId', width: 16 },
    { header: 'Patient Name', key: 'patientName', width: 22 },
    { header: 'User Category', key: 'userCategory', width: 16 },
    { header: 'Log Date', key: 'date', width: 16 },
    { header: 'Log Type', key: 'type', width: 20 },
    { header: 'Description / Symptoms', key: 'description', width: 40 },
    { header: 'Doctor Feedback / Advice', key: 'feedback', width: 35 },
  ]

  let genuineCount = 0
  let testCount = 0

  // Populate data across sheets
  for (const u of filteredUsers) {
    const prof = profileMap.get(getObjectIdString(u.profile_id)!)
    if (!prof) continue

    const patientId = u.login_id || ''
    const demographics = prof.demographics || {}
    const patientName = demographics.name || 'Unknown'
    const medicalConfig = prof.medical_config || {}
    const weeklyDosage = prof.weekly_dosage || {}
    const medicalHistory = prof.medical_history || []
    const inrHistory = prof.inr_history || []
    const healthLogs = prof.health_logs || []
    const takenDoses = medicalConfig.taken_doses || []

    const doctorIdStr = getObjectIdString(prof.assigned_doctor_id)
    const doctor = doctorIdStr ? doctorMap.get(doctorIdStr) : null
    const hospitalIdStr = getObjectIdString(prof.hospital_id)
    const hospital = hospitalIdStr ? hospitalMap.get(hospitalIdStr) : null

    // Classify user as Genuine or Test/Demo
    const classification = classifyUser(u, prof, hospital)
    if (classification.isTest) {
      testCount++
    } else {
      genuineCount++
    }

    // Format Medical History Summary
    const historySummary = medicalHistory
      .map((h: any) => `${h.diagnosis || 'Unknown'}${h.duration_value ? ` (${h.duration_value} ${h.duration_unit || ''})` : ''}`)
      .join('; ')

    // Format Latest INR
    let latestInrValue = ''
    let latestInrDate = ''
    if (inrHistory.length > 0) {
      const sortedInr = [...inrHistory].sort(
        (a: any, b: any) => new Date(b.test_date || b.uploaded_at).getTime() - new Date(a.test_date || a.uploaded_at).getTime()
      )
      latestInrValue = sortedInr[0].inr_value !== undefined ? String(sortedInr[0].inr_value) : ''
      latestInrDate = formatDate(sortedInr[0].test_date)
    }

    // Weekly schedule string representation
    const weeklyScheduleStr = `M:${weeklyDosage.monday ?? 0}, Tu:${weeklyDosage.tuesday ?? 0}, W:${weeklyDosage.wednesday ?? 0}, Th:${weeklyDosage.thursday ?? 0}, F:${weeklyDosage.friday ?? 0}, Sa:${weeklyDosage.saturday ?? 0}, Su:${weeklyDosage.sunday ?? 0}`

    // 1. Add to Overview Sheet
    const overviewRow = overviewSheet.addRow({
      loginId: patientId,
      name: patientName,
      age: demographics.age ?? '',
      gender: demographics.gender ?? '',
      phone: demographics.phone ?? '',
      phoneStatus: demographics.phone_verification?.status ?? 'PENDING',
      accountStatus: prof.account_status ?? 'Active',
      hospitalName: hospital?.name ?? 'Unassigned',
      hospitalCode: hospital?.code ?? '',
      doctorName: doctor?.name ?? 'Unassigned',
      doctorDept: doctor?.department ?? '',
      diagnosis: medicalConfig.diagnosis ?? '',
      medicalHistorySummary: historySummary,
      therapyDrug: medicalConfig.therapy_drug ?? '',
      therapyStartDate: formatDate(medicalConfig.therapy_start_date),
      targetInrMin: medicalConfig.target_inr?.min ?? 2.0,
      targetInrMax: medicalConfig.target_inr?.max ?? 3.0,
      nextReviewDate: formatDate(medicalConfig.next_review_date),
      monDose: weeklyDosage.monday ?? 0,
      tueDose: weeklyDosage.tuesday ?? 0,
      wedDose: weeklyDosage.wednesday ?? 0,
      thuDose: weeklyDosage.thursday ?? 0,
      friDose: weeklyDosage.friday ?? 0,
      satDose: weeklyDosage.saturday ?? 0,
      sunDose: weeklyDosage.sunday ?? 0,
      takenDosesCount: takenDoses.length,
      inrLogsCount: inrHistory.length,
      latestInrValue: latestInrValue,
      latestInrDate: latestInrDate,
      healthLogsCount: healthLogs.length,
      instructions: (medicalConfig.instructions || []).join('\n'),
      kinName: demographics.next_of_kin?.name ?? '',
      kinRelation: demographics.next_of_kin?.relation ?? '',
      kinPhone: demographics.next_of_kin?.phone ?? '',
    })

    // Highlight category cell
    const categoryCell = overviewRow.getCell('userCategory')
    if (classification.isTest) {
      categoryCell.font = { color: { argb: 'FFB45309' }, bold: true } // Amber-700
      categoryCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } } // Amber-100
    } else {
      categoryCell.font = { color: { argb: 'FF047857' }, bold: true } // Emerald-700
      categoryCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } } // Emerald-100
    }

    // 2. Add to Medical History Sheet
    if (medicalHistory.length > 0) {
      for (const mh of medicalHistory) {
        const row = medHistorySheet.addRow({
          loginId: patientId,
          patientName: patientName,
          userCategory: classification.classification,
          condition: mh.diagnosis ?? '',
          durationValue: mh.duration_value ?? '',
          durationUnit: mh.duration_unit ?? '',
          formattedDuration: mh.duration_value ? `${mh.duration_value} ${mh.duration_unit || ''}`.trim() : '',
        })
        const catCell = row.getCell('userCategory')
        if (classification.isTest) {
          catCell.font = { color: { argb: 'FFB45309' }, bold: true }
          catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }
        } else {
          catCell.font = { color: { argb: 'FF047857' }, bold: true }
          catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } }
        }
      }
    }

    // 3. Add to Dose Tracking Sheet
    if (takenDoses.length > 0) {
      for (const td of takenDoses) {
        const row = doseSheet.addRow({
          loginId: patientId,
          patientName: patientName,
          userCategory: classification.classification,
          therapyDrug: medicalConfig.therapy_drug ?? '',
          weeklySchedule: weeklyScheduleStr,
          takenDateTime: formatDateTime(td),
          takenDate: formatDate(td),
        })
        const catCell = row.getCell('userCategory')
        if (classification.isTest) {
          catCell.font = { color: { argb: 'FFB45309' }, bold: true }
          catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }
        } else {
          catCell.font = { color: { argb: 'FF047857' }, bold: true }
          catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } }
        }
      }
    } else {
      const row = doseSheet.addRow({
        loginId: patientId,
        patientName: patientName,
        userCategory: classification.classification,
        therapyDrug: medicalConfig.therapy_drug ?? '',
        weeklySchedule: weeklyScheduleStr,
        takenDateTime: 'No dose logs recorded',
        takenDate: '',
      })
      const catCell = row.getCell('userCategory')
      if (classification.isTest) {
        catCell.font = { color: { argb: 'FFB45309' }, bold: true }
        catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }
      } else {
        catCell.font = { color: { argb: 'FF047857' }, bold: true }
        catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } }
      }
    }

    // 4. Add to INR History Sheet
    if (inrHistory.length > 0) {
      for (const inr of inrHistory) {
        const minTarget = medicalConfig.target_inr?.min ?? 2.0
        const maxTarget = medicalConfig.target_inr?.max ?? 3.0
        const inrVal = inr.inr_value
        let inTarget = 'N/A'
        if (typeof inrVal === 'number') {
          inTarget = inrVal >= minTarget && inrVal <= maxTarget ? 'Yes' : 'No'
        }

        const fileRef = inr.file_url || (inr.file_asset_id ? `Asset ID: ${getObjectIdString(inr.file_asset_id)}` : '')

        const row = inrSheet.addRow({
          loginId: patientId,
          patientName: patientName,
          userCategory: classification.classification,
          testDate: formatDate(inr.test_date),
          uploadedAt: formatDateTime(inr.uploaded_at),
          inrValue: inrVal ?? '',
          targetRange: `${minTarget} - ${maxTarget}`,
          inTargetRange: inTarget,
          isCritical: inr.is_critical ? 'CRITICAL' : 'Normal',
          notes: inr.notes ?? '',
          fileRef: fileRef,
        })
        const catCell = row.getCell('userCategory')
        if (classification.isTest) {
          catCell.font = { color: { argb: 'FFB45309' }, bold: true }
          catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }
        } else {
          catCell.font = { color: { argb: 'FF047857' }, bold: true }
          catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } }
        }
      }
    }

    // 5. Add to Health Logs Sheet
    if (healthLogs.length > 0) {
      for (const hl of healthLogs) {
        const row = healthLogsSheet.addRow({
          loginId: patientId,
          patientName: patientName,
          userCategory: classification.classification,
          date: formatDate(hl.date),
          type: hl.type ?? '',
          description: hl.description ?? '',
          feedback: hl.feedback ?? '',
        })
        const catCell = row.getCell('userCategory')
        if (classification.isTest) {
          catCell.font = { color: { argb: 'FFB45309' }, bold: true }
          catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }
        } else {
          catCell.font = { color: { argb: 'FF047857' }, bold: true }
          catCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } }
        }
      }
    }
  }

  // Apply styling and auto-fit to all worksheets
  const allSheets = [overviewSheet, medHistorySheet, doseSheet, inrSheet, healthLogsSheet]
  for (const sheet of allSheets) {
    applyHeaderStyles(sheet)
    applyDataRowStyles(sheet)
    autoFitColumns(sheet)
  }

  // Determine output path
  const exportDir = path.join(process.cwd(), 'exports')
  if (!fs.existsSync(exportDir)) {
    fs.mkdirSync(exportDir, { recursive: true })
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19)
  const prefix = options.excludeTest ? 'genuine_patients_export' : options.onlyTest ? 'test_patients_export' : 'patients_export'
  const finalPath = options.outputPath || path.join(exportDir, `${prefix}_${timestamp}.xlsx`)

  console.log(`Writing Excel workbook to: ${finalPath}`)
  await workbook.xlsx.writeFile(finalPath)

  console.log('--- Export Complete ---')
  console.log(`Total Patients Processed: ${filteredUsers.length}`)
  console.log(`Genuine Patients: ${genuineCount}`)
  console.log(`Test / Demo Patients: ${testCount}`)
  console.log(`Overview Sheet Rows: ${overviewSheet.rowCount - 1}`)
  console.log(`Medical History Rows: ${medHistorySheet.rowCount - 1}`)
  console.log(`Dose Tracking Rows: ${doseSheet.rowCount - 1}`)
  console.log(`INR History Rows: ${inrSheet.rowCount - 1}`)
  console.log(`Health Logs Rows: ${healthLogsSheet.rowCount - 1}`)
  console.log(`File saved at: ${finalPath}`)

  await mongoose.disconnect()
}

exportPatients().catch(async (err) => {
  console.error('Export failed:', err)
  try {
    await mongoose.disconnect()
  } catch { }
  process.exit(1)
})
