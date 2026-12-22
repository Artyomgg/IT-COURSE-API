// server/src/routes/testResults.js
const express = require('express')
const router = express.Router()
const TestResult = require('../models/TestResult.js')
const Room = require('../models/Room.js')
const { authenticateToken } = require('../middleware/auth.js')

// ============================================
// 🔥 ХЕЛПЕРЫ ДЛЯ КОМНАТЫ УРОКА
// ============================================
function normalizeClass(str) {
	return String(str || '')
		.toUpperCase()
		.replace(/\s+/g, '')
		.replace(/-/g, '')
		.trim()
}

async function findActiveRoom({ teacherId, teacherName, school, className }) {
	const cls = normalizeClass(className)
	if (!cls) return null

	const candidates = await Room.find({
		status: 'active',
		className: { $exists: true, $ne: '' },
	}).lean()

	return (
		candidates.find(r => {
			if (normalizeClass(r.className) !== cls) return false

			// приоритет — по teacher_id (строковому), он точный
			if (teacherId && r.teacherId && String(r.teacherId) === String(teacherId)) {
				// school тоже проверяем, если есть
				if (
					school &&
					r.school &&
					r.school.trim().toLowerCase() !== String(school).trim().toLowerCase()
				)
					return false
				return true
			}

			// fallback — по ФИО учителя
			if (
				teacherName &&
				r.teacherName &&
				r.teacherName.trim().toLowerCase() === String(teacherName).trim().toLowerCase()
			) {
				if (
					school &&
					r.school &&
					r.school.trim().toLowerCase() !== String(school).trim().toLowerCase()
				)
					return false
				return true
			}

			return false
		}) || null
	)
}

async function syncRoomWithResult(req, data) {
	try {
		const room = await findActiveRoom({
			teacherId: data.teacher_id,
			teacherName: data.teacher_name,
			school: data.school,
			className: data.student_class,
		})
		if (!room) return

		const roomDoc = await Room.findById(room._id)
		if (!roomDoc || roomDoc.status !== 'active') return

		const fullName = `${data.student_last_name || ''} ${data.student_first_name || ''}`.trim()
		const clientId = `${normalizeClass(data.student_class)}_${(data.student_last_name || '').toLowerCase()}_${(data.student_first_name || '').toLowerCase()}_${data.test_id}`

		// 🔥 уникальность: один ученик + один тест = одна запись в комнате
		let participant = roomDoc.participants.find(p => p.clientId === clientId)
		if (!participant) {
			roomDoc.participants.push({
				clientId,
				name: fullName || 'Ученик',
				testId: Number(data.test_id),
				testTitle: data.test_title || '',
				joinedAt: new Date(),
				status: 'joined',
			})
			participant = roomDoc.participants[roomDoc.participants.length - 1]
		}

		if (participant.status === 'submitted') return

		participant.status = 'submitted'
		participant.submittedAt = new Date()
		participant.testId = Number(data.test_id)
		participant.testTitle = data.test_title || ''
		participant.score = Number(data.score) || 0
		participant.maxScore = Number(data.max_score) || 0
		participant.percent =
			typeof data.percentage === 'number' && !Number.isNaN(data.percentage)
				? Math.round(data.percentage)
				: participant.maxScore > 0
					? Math.round((participant.score / participant.maxScore) * 100)
					: 0
		participant.answers = Object.entries(data.answers || {}).map(([questionId, answer]) => ({
			questionId,
			answer,
			correct: false,
		}))
		participant.durationSec = 0

		await roomDoc.save()

		const io = req.app.get('io')
		if (io) {
			io.to(`room:${roomDoc.code}`).emit('room:state', roomDoc)
			io.to(`room:${roomDoc.code}`).emit('room:result', participant)
		}
	} catch (e) {
		console.error('⚠️ syncRoomWithResult error:', e.message)
	}
}

// ============================================
// ✅ ПУБЛИЧНЫЕ МАРШРУТЫ
// ============================================

router.post('/', async (req, res) => {
	try {
		const resultData = req.body

		if (!resultData.created_at) {
			resultData.created_at = new Date()
		}

		const result = new TestResult(resultData)
		await result.save()

		await syncRoomWithResult(req, resultData)

		res.status(201).json(result)
	} catch (err) {
		console.error('❌ Ошибка сохранения результата:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

router.get('/students', async (req, res) => {
	try {
		const { school, teacher } = req.query

		const query = {}
		if (school) query.school = school
		if (teacher) query.teacher_name = teacher

		const results = await TestResult.find(query).select(
			'student_first_name student_last_name student_class',
		)

		const seen = new Set()
		const uniqueStudents = []
		results.forEach(r => {
			if (!r.student_first_name || !r.student_last_name) return
			const key = `${r.student_last_name}_${r.student_first_name}`
				.toLowerCase()
				.replace(/\s+/g, ' ')
				.trim()
			if (!seen.has(key)) {
				seen.add(key)
				uniqueStudents.push({
					first_name: r.student_first_name,
					last_name: r.student_last_name,
					class: r.student_class || '',
				})
			}
		})

		res.json(uniqueStudents)
	} catch (err) {
		console.error('❌ Ошибка получения учеников:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

// ============================================
// 🔒 АДМИНСКИЕ МАРШРУТЫ
// ============================================

router.get('/', authenticateToken, async (req, res) => {
	try {
		const { class: classFilter, testId, student, dateFrom, dateTo, testTitle } = req.query

		let query = {}

		if (req.user.role === 'teacher') {
			query.teacher_id = String(req.user.id)
		} else if (req.user.role === 'school_admin') {
			if (req.user.school) {
				query.school = req.user.school
			}
		}

		if (classFilter) query.student_class = classFilter
		if (testId) query.test_id = parseInt(testId)
		if (testTitle) query.test_title = { $regex: testTitle, $options: 'i' }
		if (student) {
			query.$or = [
				{ student_first_name: { $regex: student, $options: 'i' } },
				{ student_last_name: { $regex: student, $options: 'i' } },
			]
		}
		if (dateFrom || dateTo) {
			query.created_at = {}
			if (dateFrom) query.created_at.$gte = new Date(dateFrom)
			if (dateTo) query.created_at.$lte = new Date(dateTo + 'T23:59:59')
		}

		const results = await TestResult.find(query).sort({ created_at: -1 })

		res.json(results)
	} catch (err) {
		console.error('❌ Ошибка получения результатов:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

router.post('/batch', authenticateToken, async (req, res) => {
	try {
		const { results } = req.body

		if (!results || !Array.isArray(results) || results.length === 0) {
			return res.status(400).json({ error: 'Нужен массив результатов' })
		}

		const saved = await TestResult.insertMany(results)
		res.status(201).json(saved)
	} catch (err) {
		console.error('❌ Ошибка массового сохранения:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

router.delete('/:id', authenticateToken, async (req, res) => {
	try {
		const { id } = req.params

		const result = await TestResult.findById(id)
		if (!result) {
			return res.status(404).json({ error: 'Результат не найден' })
		}

		if (req.user.role === 'teacher' && result.teacher_id !== String(req.user.id)) {
			return res.status(403).json({ error: 'Нет прав на удаление' })
		}
		if (req.user.role === 'school_admin' && req.user.school && result.school !== req.user.school) {
			return res.status(403).json({ error: 'Нет прав на удаление' })
		}

		await TestResult.findByIdAndDelete(id)
		res.json({ message: 'Результат удалён' })
	} catch (err) {
		console.error('❌ Ошибка удаления:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

router.get('/metadata', authenticateToken, async (req, res) => {
	try {
		let query = {}

		if (req.user.role === 'teacher') {
			query.teacher_id = String(req.user.id)
		} else if (req.user.role === 'school_admin') {
			if (req.user.school) query.school = req.user.school
		}

		const results = await TestResult.find(query)

		const uniqueClasses = [...new Set(results.map(r => r.student_class).filter(Boolean))].sort()
		const uniqueTests = [...new Set(results.map(r => r.test_id).filter(Boolean))].sort(
			(a, b) => a - b,
		)
		const uniqueTestTitles = [...new Set(results.map(r => r.test_title).filter(Boolean))].sort()
		const uniqueTeachers = [...new Set(results.map(r => r.teacher_name).filter(Boolean))].sort()

		res.json({
			uniqueClasses,
			uniqueTests: uniqueTests.map(id => ({ id, title: `Тест #${id}` })),
			uniqueTestTitles,
			uniqueTeachers,
		})
	} catch (err) {
		console.error('❌ Ошибка метаданных:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

router.delete('/clean', authenticateToken, async (req, res) => {
	try {
		const { maxRecords = 10000, maxAgeDays = 180 } = req.query

		const cutoffDate = new Date()
		cutoffDate.setDate(cutoffDate.getDate() - parseInt(maxAgeDays))

		const count = await TestResult.countDocuments()

		if (count <= parseInt(maxRecords)) {
			return res.json({ message: 'Очистка не требуется', deleted: 0, total: count })
		}

		const toDelete = count - parseInt(maxRecords)
		const oldResults = await TestResult.find({ created_at: { $lt: cutoffDate } })
			.sort({ created_at: 1 })
			.limit(toDelete)

		const ids = oldResults.map(r => r._id)
		const result = await TestResult.deleteMany({ _id: { $in: ids } })

		res.json({
			message: 'Очистка выполнена',
			deleted: result.deletedCount,
			total: count - result.deletedCount,
		})
	} catch (err) {
		console.error('❌ Ошибка очистки:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

module.exports = router
