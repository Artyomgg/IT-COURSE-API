// server.js
require('dotenv').config()
const express = require('express')
const mongoose = require('mongoose')
const cors = require('cors')
const http = require('http')
const { Server } = require('socket.io')

const authRoutes = require('./src/routes/auth')
const teacherRoutes = require('./src/routes/teachers')
const testResultsRoutes = require('./src/routes/testResults')
const interactivesRoutes = require('./src/routes/interactives')
const notificationRoutes = require('./src/routes/notifications')
const permissionsRoutes = require('./src/routes/permissions')
const testsRoutes = require('./src/routes/tests')
const classesRoutes = require('./src/routes/classes')
const newsRoutes = require('./src/routes/news')
const sectionsRoutes = require('./src/routes/sections')
const schoolRequestsRoutes = require('./src/routes/schoolRequests')
const roomsRoutes = require('./src/routes/rooms')

const app = express()
const PORT = process.env.PORT || 5000

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ limit: '10mb', extended: true }))
app.use(cors())

const server = http.createServer(app)
const io = new Server(server, {
	cors: { origin: true, credentials: true },
})
app.set('io', io)

const Room = require('./src/models/Room.js')

io.on('connection', socket => {
	socket.on('room:watch', async ({ code }) => {
		if (!code) return
		const normalized = String(code).toUpperCase()
		socket.join(`room:${normalized}`)
		try {
			const room = await Room.findOne({ code: normalized }).lean()
			if (room) socket.emit('room:state', room)
		} catch (e) {}
	})

	socket.on('room:student_join', ({ code }) => {
		if (!code) return
		socket.join(`room:${String(code).toUpperCase()}`)
	})

	socket.on('disconnect', () => {})
})

app.use('/api/auth', authRoutes)
app.use('/api/teachers', teacherRoutes)
app.use('/api/test-results', testResultsRoutes)
app.use('/api/interactives', interactivesRoutes)
app.use('/api/notifications', notificationRoutes)
app.use('/api/permissions', permissionsRoutes)
app.use('/api/tests', testsRoutes)
app.use('/api/classes', classesRoutes)
app.use('/api/news', newsRoutes)
app.use('/api/sections', sectionsRoutes)
app.use('/api/school-requests', schoolRequestsRoutes)
app.use('/api/rooms', roomsRoutes)

app.get('/health', (req, res) => {
	res.json({
		status: 'ok',
		timestamp: new Date().toISOString(),
		uptime: process.uptime(),
		memory: process.memoryUsage(),
	})
})

app.get('/ping', (req, res) => res.send('pong'))

app.use((err, req, res, next) => {
	console.error('❌ Ошибка:', err.stack)
	res.status(500).json({ error: 'Внутренняя ошибка сервера' })
})

mongoose
	.connect(process.env.MONGODB_URI)
	.then(() => {
		console.log('✅ MongoDB Atlas подключена')
		console.log('🚀 Сервер готов к работе')
		server.listen(PORT, () => {
			console.log(`🌐 Сервер запущен на http://localhost:${PORT}`)
		})
	})
	.catch(err => console.error('❌ Ошибка подключения к MongoDB:', err))
