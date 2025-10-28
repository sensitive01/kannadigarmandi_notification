const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const admin = require("./config/firebaseAdmin");
const axios = require('axios');

// Configuration
const { PORT } = require("./config/variables.js");
const dbConnect = require("./config/dbConnect.js");

// Initialize Express app
const app = express();

// Database Connection
dbConnect();

// Middleware
app.use(cookieParser());
app.use(express.json());

// CORS Configuration
const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:3001",
  "https://parkmywheel.netlify.app"
];

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      console.error(`CORS error for origin: ${origin}`);
      callback(new Error("Not allowed by CORS"));
    }
  },
  credentials: true,
};

app.use(cors(corsOptions));
app.disable("x-powered-by");

// Health check endpoint
app.get('/sen', (req, res) => {
  res.status(200).json({ status: 'OK', message: 'Notification service is running' });
});

// Send notification to all users by fetching FCM tokens from the API
app.post('/api/send-notifications', async (req, res) => {
  try {
    const { title, message, imageUrl, data = {} } = req.body;

    if (!title || !message) {
      return res.status(400).json({ success: false, message: 'Title and message are required' });
    }

    // Fetch FCM tokens from the external API
    const response = await axios.get('https://kannadigaramandi.com/APIs/fethfcmtoken');
    const users = response.data;
    
    if (!users || !Array.isArray(users) || users.length === 0) {
      return res.status(400).json({ success: false, message: 'No users found to send notifications' });
    }

    // Extract FCM tokens from the response
    const tokens = users.map(user => user.fcmtoken).filter(token => token && token.trim() !== '');
    
    if (tokens.length === 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'No valid FCM tokens found',
        debug: { receivedUsers: users.length, validTokens: tokens.length }
      });
    }
    
    console.log(`Found ${tokens.length} valid FCM tokens out of ${users.length} users`);

    // Create a message for each token
    const messages = tokens.map(token => {
      const notification = {
        notification: {
          title,
          body: message,
        },
        data: {
          ...data,
          click_action: 'FLUTTER_NOTIFICATION_CLICK',
        },
        token: token
      };

      // Add image if provided
      if (imageUrl) {
        notification.notification.image = imageUrl;
      }

      return notification;
    });

    // Send all messages
    const responses = await Promise.all(
      messages.map(message => 
        admin.messaging().send(message)
          .then(response => ({
            token: message.token,
            success: true,
            messageId: response
          }))
          .catch(error => ({
            token: message.token,
            success: false,
            error: error.message
          }))
      )
    );

    // Count successful and failed notifications
    const successCount = responses.filter(r => r.success).length;
    const failedCount = responses.length - successCount;

    res.json({
      success: true,
      message: `Notifications sent successfully to ${successCount} devices, ${failedCount} failed`,
      results: responses
    });

  } catch (error) {
    console.error('Error sending notifications:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to send notifications',
      error: error.message
    });
  }
});

// Start Server
app.listen(PORT, () => {
  console.log(`Notification service running at http://localhost:${PORT}`);
});