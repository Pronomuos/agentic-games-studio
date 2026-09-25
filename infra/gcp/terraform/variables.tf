variable "project_id" {
  type        = string
  description = "GCP project ID"
}

variable "region" {
  type    = string
  default = "europe-west1"
}

variable "zone" {
  type    = string
  default = "europe-west1-b"
}

variable "instance_name" {
  type    = string
  default = "flumen-games-prod"
}

variable "machine_type" {
  type    = string
  default = "e2-standard-4"
}

variable "boot_disk_gb" {
  type    = number
  default = 50
}

variable "ssh_user" {
  type    = string
  default = "yauser"
}

variable "ssh_public_key" {
  type        = string
  description = "OpenSSH public key for SSH user"
}

variable "ssh_cidr_allow" {
  type    = string
  default = "0.0.0.0/0"
}
