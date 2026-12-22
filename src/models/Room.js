// server/src/models/Room.js
const mongoose = require('mongoose')

const participantSchema = new mongoose.Schema({
	clientId: { type: String, required: true },
	name: { type: String, required: true },
	testId: { type: Number }, // какой тест сдал
	testTitle: { type: String, default: '' },
	joinedAt: { type: Date, default: Date.now },
	submittedAt: { type: Date },
	status: {
		type: String,
		enum: ['joined', 'submitted'],
		default: 'joined',
	},
	score: { type: Number, default: 0 },
	maxScore: { type: Number, default: 0 },
	percent: { type: Number, default: 0 },
	answers: [{ questionId: String, answer: mongoose.Schema.Types.Mixed, correct: Boolean }],
	durationSec: { type: Number, default: 0 },
})

const roomSchema = new mongoose.Schema(
	{
		code: { type: String, required: true, unique: true, index: true },
		teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', required: true },
		teacherId: { type: String, index: true }, // строковый id для быстрого поиска
		teacherName: { type: String, default: '' },
		school: { type: String, default: '' },
		className: { type: String, default: '' },
		status: { type: String, enum: ['active', 'closed'], default: 'active' },
		participants: [participantSchema],
		closedAt: Date,
	},
	{ timestamps: true },
)

module.exports = mongoose.models.Room || mongoose.model('Room', roomSchema)
