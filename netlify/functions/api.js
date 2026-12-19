const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const serverless = require('serverless-http');
const { connectLambda } = require('@netlify/blobs');
const apiRoutes = require('../../routes/api');

const app = express();

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(cors());
app.use(express.json({ limit: '10kb' }));

// Obsługa zarówno ścieżek po przekierowaniu /api/*, jak i bezpośrednich /.netlify/functions/api/*
app.use('/api', apiRoutes);
app.use('/.netlify/functions/api', apiRoutes);
app.use('/', apiRoutes);

app.use((err, req, res, next) => {
  console.error('Serverless API error:', err.message);
  res.status(500).json({ error: 'Wystąpił błąd serwera. Spróbuj ponownie.' });
});

const serverlessHandler = serverless(app);

exports.handler = async (event, context) => {
  if (event && event.blobs) {
    connectLambda(event);
  }
  if (event && event.body == null) {
    event.body = '';
  }
  return serverlessHandler(event, context);
};
