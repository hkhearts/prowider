import mongoose from 'mongoose';

const CounterSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    seq: { type: Number, required: true, default: 0 },
  },
  { timestamps: true }
);

const ServiceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      enum: ['Service 1', 'Service 2', 'Service 3'],
    },
    description: {
      type: String,
      required: true,
    },
    mandatoryProviderIds: {
      type: [Number],
      required: true,
    },
    poolProviderIds: {
      type: [Number],
      required: true,
    },
    slotsRequired: {
      type: Number,
      required: true,
      default: 3,
      min: 1,
    },
  },
  { timestamps: true }
);

const ProviderSchema = new mongoose.Schema(
  {
    providerId: {
      type: Number,
      required: true,
      unique: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
    },
    services: {
      type: [String],
      required: true,
      default: [],
    },
    monthlyQuotaLimit: {
      type: Number,
      required: true,
      default: 10,
      min: 1,
    },
    monthlyQuota: {
      type: Number,
      required: true,
      default: 10,
      min: 0,
    },
    leadsReceived: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
      index: true,
    },
    subscriptionStatus: {
      type: String,
      enum: ['active', 'pending', 'expired', 'failed'],
      default: 'active',
    },
    subscriptionUpdatedAt: {
      type: Date,
      default: Date.now,
    },
    lastAssignedAt: {
      type: Date,
      required: true,
      default: new Date(0),
      index: true,
    },
    lastAssignedSeq: {
      type: Number,
      required: true,
      default: 0,
      index: true,
    },
  },
  { timestamps: true }
);

ProviderSchema.index({ isActive: 1, monthlyQuota: 1, lastAssignedSeq: 1, providerId: 1 });

const LeadSchema = new mongoose.Schema(
  {
    customerName: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    city: {
      type: String,
      required: true,
      trim: true,
    },
    serviceType: {
      type: String,
      enum: ['Service 1', 'Service 2', 'Service 3'],
      required: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    assignedProviders: {
      type: [Number],
      required: true,
      default: [],
    },
    status: {
      type: String,
      enum: ['assigned', 'pending_allocation', 'contacted', 'converted', 'failed'],
      default: 'pending_allocation',
      index: true,
    },
    pendingReason: {
      type: String,
      default: null,
    },
    allocationAttempts: {
      type: Number,
      default: 0,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

// Enforces duplicate prevention at database level even under concurrent submissions
LeadSchema.index({ phone: 1, serviceType: 1 }, { unique: true });
LeadSchema.index({ createdAt: -1 });
LeadSchema.index({ status: 1, createdAt: -1 });
LeadSchema.index({ assignedProviders: 1, createdAt: -1 });
LeadSchema.index({ serviceType: 1, createdAt: -1 });

const LeadAssignmentSchema = new mongoose.Schema(
  {
    leadId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Lead',
      required: true,
      index: true,
    },
    providerId: {
      type: Number,
      required: true,
      index: true,
    },
    serviceType: {
      type: String,
      required: true,
    },
    isMandatory: {
      type: Boolean,
      default: false,
    },
    notificationStatus: {
      type: String,
      enum: ['pending', 'sent', 'failed'],
      default: 'pending',
      index: true,
    },
    notificationError: {
      type: String,
      default: null,
    },
    notificationAttempts: {
      type: Number,
      default: 0,
    },
    lastNotificationAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Guarantees a provider can NEVER receive the same lead twice
LeadAssignmentSchema.index({ leadId: 1, providerId: 1 }, { unique: true });
LeadAssignmentSchema.index({ providerId: 1, createdAt: -1 });

const PaymentSchema = new mongoose.Schema(
  {
    paymentId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    providerId: {
      type: Number,
      required: true,
      index: true,
    },
    planName: {
      type: String,
      default: 'Monthly Lead Pack (10 Leads)',
    },
    amount: {
      type: Number,
      required: true,
      default: 999,
    },
    currency: {
      type: String,
      default: 'INR',
    },
    status: {
      type: String,
      enum: ['pending', 'succeeded', 'failed'],
      default: 'pending',
      index: true,
    },
    webhookEventId: {
      type: String,
      default: null,
    },
    failureReason: {
      type: String,
      default: null,
    },
    paidAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

const WebhookEventSchema = new mongoose.Schema(
  {
    eventId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    eventType: {
      type: String,
      required: true,
    },
    paymentId: {
      type: String,
      default: null,
    },
    providerId: {
      type: Number,
      default: null,
    },
    status: {
      type: String,
      enum: [
        'processing',
        'processed',
        'failed_payment',
        'duplicate_payment',
        'rejected_signature',
        'error',
      ],
      default: 'processing',
    },
    message: {
      type: String,
      default: null,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    processedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

WebhookEventSchema.index({ processedAt: -1 });

export const Counter = mongoose.models.Counter || mongoose.model('Counter', CounterSchema);
export const Service = mongoose.models.Service || mongoose.model('Service', ServiceSchema);
export const Provider = mongoose.models.Provider || mongoose.model('Provider', ProviderSchema);
export const Lead = mongoose.models.Lead || mongoose.model('Lead', LeadSchema);
export const LeadAssignment =
  mongoose.models.LeadAssignment || mongoose.model('LeadAssignment', LeadAssignmentSchema);
export const Payment = mongoose.models.Payment || mongoose.model('Payment', PaymentSchema);
export const WebhookEvent =
  mongoose.models.WebhookEvent || mongoose.model('WebhookEvent', WebhookEventSchema);

const schemas = {
  Counter,
  Service,
  Provider,
  Lead,
  LeadAssignment,
  Payment,
  WebhookEvent,
};

export default schemas;
