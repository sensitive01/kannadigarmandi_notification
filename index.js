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

// Process users and send notifications
async function processUsers(users, { title, message, imageUrl, data }, res) {
  try {
    if (!title || !message) {
      return res.status(400).json({ success: false, message: 'Title and message are required' });
    }

    // Extract and validate FCM tokens
    const tokens = users.map(user => user.fcmtoken).filter(token => {
      const isValid = token && typeof token === 'string' && token.trim() !== '';
      if (!isValid) {
        console.log('Invalid token found:', token);
      }
      return isValid;
    });
    
    console.log(`Found ${tokens.length} valid FCM tokens out of ${users.length} users`);
    
    if (tokens.length === 0) {
      console.error('No valid FCM tokens found in the response');
      return res.status(400).json({ 
        success: false, 
        message: 'No valid FCM tokens found',
        debug: { 
          receivedUsers: users.length, 
          validTokens: tokens.length,
          sampleUser: users[0]
        }
      });
    }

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

    console.log('Sending notifications to', messages.length, 'tokens...');
    const startTime = Date.now();
    
    const responses = await Promise.all(
      messages.map((message, index) => {
        console.log(`Sending message ${index + 1}/${messages.length} to token: ${message.token.substring(0, 20)}...`);
        return admin.messaging().send(message)
          .then(response => {
            console.log(`Successfully sent to token (${index + 1}):`, response);
            return {
              token: message.token.substring(0, 20) + '...',
              success: true,
              messageId: response
            };
          })
          .catch(error => {
            console.error(`Error sending to token (${index + 1}):`, error.message);
            return {
              token: message.token.substring(0, 20) + '...',
              success: false,
              error: error.message
            };
          });
      })
    );
    
    const endTime = Date.now();
    console.log(`Notification sending completed in ${(endTime - startTime) / 1000} seconds`);

    const successCount = responses.filter(r => r.success).length;
    const failedCount = responses.length - successCount;
    
    console.log('Notification Summary:', {
      total: responses.length,
      success: successCount,
      failed: failedCount,
      successRate: responses.length > 0 ? (successCount / responses.length * 100).toFixed(2) + '%' : '0%'
    });

    return {
      success: true,
      message: `Notifications sent successfully to ${successCount} devices, ${failedCount} failed`,
      summary: {
        total: responses.length,
        success: successCount,
        failed: failedCount,
        successRate: responses.length > 0 ? (successCount / responses.length * 100).toFixed(2) + '%' : '0%'
      },
      results: responses
    };
    
  } catch (error) {
    console.error('Error in processUsers:', {
      message: error.message,
      stack: error.stack
    });
    
    throw error; // Re-throw to be handled by the calling function
  }
}

// Send notification to all users by fetching FCM tokens from the API
app.post('/api/send-notifications', async (req, res) => {
  try {
    const { title, message, imageUrl, data = {} } = req.body;
    
    if (!title || !message) {
      return res.status(400).json({ 
        success: false, 
        message: 'Title and message are required' 
      });
    }

    const fcmApiUrl = process.env.FCM_API_URL || 'https://kannadigaramandi.com/APIs/fetchfcmtoken.php';
    
    try {
      console.log(`Fetching FCM tokens from: ${fcmApiUrl}`);
      
      // Try with different HTTP methods and endpoints
      const endpointsToTry = [
        { method: 'get', url: fcmApiUrl },
        { method: 'post', url: fcmApiUrl },
        { method: 'get', url: fcmApiUrl.toLowerCase() },
        { method: 'get', url: fcmApiUrl.replace('APIs', 'api') },
      ];

      let response;
      let lastError;

      for (const endpoint of endpointsToTry) {
        try {
          console.log(`Trying ${endpoint.method.toUpperCase()} ${endpoint.url}`);
          response = await axios({
            method: endpoint.method,
            url: endpoint.url,
            timeout: 10000,
            headers: {
              'Accept': 'application/json',
              'Content-Type': 'application/json',
              'User-Agent': 'ParkMyWheels-Notification-Service/1.0'
            },
            // Add any required authentication headers here if needed
            // headers: {
            //   'Authorization': 'Bearer YOUR_AUTH_TOKEN',
            //   ...
            // },
            // Uncomment and add any required request data if needed
            // data: {}
          });

          if (response.data) {
            console.log(`Successfully received response from ${endpoint.method.toUpperCase()} ${endpoint.url}`);
            break;
          }
        } catch (error) {
          lastError = error;
          console.warn(`Attempt failed (${endpoint.method.toUpperCase()} ${endpoint.url}):`, error.message);
        }
      }

      if (!response || !response.data) {
        throw lastError || new Error('Failed to fetch FCM tokens: No successful response from any endpoint');
      }

      const users = Array.isArray(response.data) ? response.data : [response.data];
      
      if (users.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'No users found to send notifications',
          debug: { 
            url: fcmApiUrl, 
            status: response.status 
          }
        });
      }

      // Process the users and send notifications
      const result = await processUsers(users, { title, message, imageUrl, data }, res);
      return res.json(result);

    } catch (error) {
      console.error('Error in notification service:', {
        message: error.message,
        stack: error.stack,
        request: {
          body: req.body,
          headers: req.headers
        },
        ...(error.response && {
          status: error.response.status,
          statusText: error.response.statusText,
          data: error.response.data
        })
      });

      const errorResponse = {
        success: false,
        message: 'Failed to process notification request',
        error: error.message
      };

      if (error.response) {
        errorResponse.debug = {
          status: error.response.status,
          statusText: error.response.statusText
        };
      }

      return res.status(error.response?.status || 500).json(errorResponse);
    }
  } catch (error) {
    console.error('Unexpected error in notification endpoint:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: process.env.NODE_ENV === 'production' ? 'An unexpected error occurred' : error.message,
      ...(process.env.NODE_ENV !== 'production' && { stack: error.stack })
    });
  }
});

// Start Server
app.listen(PORT, () => {
  console.log(`Notification service running at http://localhost:${PORT}`);
});