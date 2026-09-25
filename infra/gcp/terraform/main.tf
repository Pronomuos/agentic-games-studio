provider "google" {
  project = var.project_id
  region  = var.region
  zone    = var.zone
}

# This project may lack legacy default-allow-http/https; open web ports explicitly.

resource "google_compute_firewall" "games_web" {
  name    = "${var.instance_name}-allow-http-https"
  network = "default"

  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }

  source_ranges = [var.ssh_cidr_allow]
  target_tags   = [var.instance_name]
}

resource "google_compute_address" "games" {
  name   = "${var.instance_name}-ip"
  region = var.region
}

resource "google_compute_instance" "games" {
  name         = var.instance_name
  machine_type = var.machine_type
  tags         = [var.instance_name]

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
      size  = var.boot_disk_gb
    }
  }

  network_interface {
    network = "default"
    access_config {
      nat_ip = google_compute_address.games.address
    }
  }

  depends_on = [google_compute_address.games]

  metadata = {
    ssh-keys = "${var.ssh_user}:${trimspace(var.ssh_public_key)}"
  }

  metadata_startup_script = file("${path.module}/startup.sh")

  service_account {
    scopes = ["cloud-platform"]
  }
}
