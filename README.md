# Inventory & Asset Management System (Backend API)

The backend API for the Asset Management System. Built with **Node.js**, **Express**, and **PostgreSQL** to handle authentication, user permissions, asset lifecycle management, and email notifications.

---

## Features

### Authentication & Authorization
* **Forgot Password & Emails:** Handles password reset requests and registration emails using **Nodemailer**.
* **Role-Based Permissions:** Sets user permissions at login so the frontend can restrict access dynamically.
* **Security & Encryption:** Data hashing and encryption handled using **CryptoJS**.

### Core Data Operations (CRUD)
* **Users & Permissions:** Endpoints to add, edit, delete, and view user profiles and access roles.
* **Assets & Categories:** Full CRUD endpoints to manage equipment (laptops, phones), assign items to users, and handle categories.
* **Locations:** Full CRUD endpoints for managing physical sites, offices, and room assignments.

---

## Tech Stack

* **Runtime Environment:** Node.js
* **Framework:** Express.js
* **Database:** PostgreSQL
* **Email Service:** Nodemailer
* **Security & Crypto:** CryptoJS
* **HTTP Client:** Axios *(for external service integrations)*
# inventory_system_be
