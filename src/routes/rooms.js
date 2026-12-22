// server/src/routes/rooms.js
const express = require('express')
const router = express.Router()
const crypto = require('crypto')
const Room = require('../models/Room.js')
const Teacher = require('../models/Teacher.js')
const { authenticateToken } = require('../middleware/auth.js')

function generateCode(length = 5) {
	const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
	let code = ''
	const bytes = crypto.randomBytes(length)
	for (let i = 0; i < length; i++) code += alphabet[bytes[i] % alphabet.length]
	return code
}

// POST /api/rooms — создать комнату для класса (без привязки к тесту)
router.post('/', authenticateToken, async (req, res) => {
	try {
		const { role, id: teacherId, school: tokenSchool } = req.user
		if (!['teacher', 'school_admin', 'super_admin'].includes(role)) {
			return res.status(403).json({ error: 'Недостаточно прав' })
		}

		const { className } = req.body
		if (!className || !String(className).trim()) {
			return res.status(400).json({ error: 'Укажите класс (например, 8Б)' })
		}

		const teacherDoc = await Teacher.findById(teacherId).select('full_name school').lean()

		let code
		for (let i = 0; i < 10; i++) {
			code = generateCode(5)
			if (!(await Room.exists({ code }))) break
		}

		const room = await Room.create({
			code,
			teacher: teacherId,
			teacherId: String(teacherId),
			teacherName: teacherDoc?.full_name || '',
			school: teacherDoc?.school || tokenSchool || '',
			className: String(className).trim(),
			status: 'active',
		})

		res.status(201).json(room)
	} catch (err) {
		console.error('❌ Ошибка создания комнаты:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

// GET /api/rooms/:code — комната (для экрана)
router.get('/:code', async (req, res) => {
	try {
		const code = String(req.params.code || '')
			.trim()
			.toUpperCase()
		const room = await Room.findOne({ code }).lean()
		if (!room) return res.status(404).json({ error: 'Комната не найдена' })
		res.json({ room })
	} catch (err) {
		console.error('❌ Ошибка получения комнаты:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

// GET /api/rooms/:code/state — polling fallback
router.get('/:code/state', async (req, res) => {
	try {
		const code = String(req.params.code || '')
			.trim()
			.toUpperCase()
		const room = await Room.findOne({ code }).lean()
		if (!room) return res.status(404).json({ error: 'Комната не найдена' })
		res.json(room)
	} catch (err) {
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

// POST /api/rooms/:code/close — закрыть комнату
router.post('/:code/close', authenticateToken, async (req, res) => {
	try {
		const code = String(req.params.code || '')
			.trim()
			.toUpperCase()
		const room = await Room.findOne({ code })
		if (!room) return res.status(404).json({ error: 'Комната не найдена' })

		if (
			String(room.teacher) !== String(req.user.id) &&
			!['school_admin', 'super_admin'].includes(req.user.role)
		) {
			return res.status(403).json({ error: 'Недостаточно прав' })
		}

		room.status = 'closed'
		room.closedAt = new Date()
		await room.save()

		const io = req.app.get('io')
		if (io) {
			io.to(`room:${code}`).emit('room:state', room)
			io.to(`room:${code}`).emit('room:closed', { code })
		}

		res.json(room)
	} catch (err) {
		console.error('❌ Ошибка закрытия комнаты:', err)
		res.status(500).json({ error: 'Ошибка сервера' })
	}
})

module.exports = router
